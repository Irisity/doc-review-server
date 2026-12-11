import { VERSION } from '@doc-review/core/version';
import { fileURLToPath } from 'node:url';
import { closeCommand } from './close';
import { stateDirPath } from './cursor';
import { dataDirPath } from './data-dir';
import { CliError, UsageError } from './errors';
import { commentsCommand, replyCommand, resolveCommand } from './comments';
import { publishCommand } from './publish';
import type { ConnectOptions } from './server';
import { waitCommand, watchCommand } from './watch';

const DEFAULT_PORT = 6380;

const HELP = `Usage: doc-review <command> [options]

Publishes markdown and HTML documents for review on a doc-review server.

Commands:
  publish   Upload files as new revisions, and print the review's link.
  watch     Keep running, and print each event the agent acts on as it arrives.
  wait      Print the events the agent acts on after the last one handled, and exit.
  comments  List a review's threads, with their anchors and replies.
  reply     Reply in a thread, with text from standard input.
  resolve   Resolve a thread.
  close     Close a review.

Run doc-review <command> --help for a command's options.

Environment:
  DOC_REVIEW_DATA_DIR  The data directory. Defaults to ~/.local/share/doc-review-server.
  DOC_REVIEW_PORT      The port of a server this tool starts. Defaults to ${DEFAULT_PORT}.

watch and wait save their cursor for each review under ~/.local/state/doc-review.
`;

/** What every command reads from its surroundings. */
export interface Context {
  cwd: string;
  dataDir: string;
  /** The folder that holds the saved cursors of watch and wait. */
  stateDir: string;
  connectOptions: ConnectOptions;
  out: (text: string) => void;
  err: (line: string) => void;
}

const COMMANDS: Record<string, (args: string[], context: Context) => Promise<number>> = {
  publish: publishCommand,
  watch: watchCommand,
  wait: waitCommand,
  comments: commentsCommand,
  reply: replyCommand,
  resolve: resolveCommand,
  close: closeCommand,
};

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const [command, ...args] = argv;
  if (command === undefined || command === '--help' || command === 'help') {
    process.stdout.write(HELP);
    return command === undefined ? 2 : 0;
  }
  if (command === '--version') {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  const run = COMMANDS[command];
  if (!run) throw new UsageError(`Unknown command: ${command}. Run doc-review --help.`);

  const dataDir = dataDirPath(env);
  const context: Context = {
    cwd: process.cwd(),
    dataDir,
    stateDir: stateDirPath(),
    connectOptions: {
      dataDir,
      port: portFrom(env),
      serverLauncher: fileURLToPath(new URL('../../../bin/doc-review-server', import.meta.url)),
      env,
    },
    out: (text) => process.stdout.write(text),
    err: (line) => process.stderr.write(`${line}\n`),
  };
  return run(args, context);
}

function portFrom(env: NodeJS.ProcessEnv): number {
  const value = env.DOC_REVIEW_PORT;
  if (value === undefined || value === '') return DEFAULT_PORT;
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new UsageError(`DOC_REVIEW_PORT must be a number from 1 to 65535, not ${value}.`);
  }
  return port;
}

main(process.argv.slice(2), process.env).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof CliError) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = error.exitCode;
    } else if ((error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) {
      process.stderr.write(`${(error as Error).message}\n`);
      process.exitCode = 2;
    } else {
      process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
      process.exitCode = 1;
    }
  },
);

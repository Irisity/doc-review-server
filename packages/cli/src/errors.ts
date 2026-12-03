/**
 * A failure the tool reports as its message alone, without a stack, and
 * exits with `exitCode`.
 */
export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

/** A command line the tool doesn't understand. */
export class UsageError extends CliError {
  constructor(message: string) {
    super(message, 2);
  }
}

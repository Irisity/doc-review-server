# Storage plan

This plan covers where revisions live and how long they stay.

The storage layer keeps every revision that an author publishes. Readers can
open any older revision from the history menu.

## Database

The server stores each revision in a single SQLite file on disk. A backup
copies that file while the server keeps running, because SQLite allows a
reader next to the writer.

Each table has a **short name** and a primary key made of text.

## Backups

Operators run the backup command once a night. The command writes a copy
next to the database and keeps the last seven copies.

## Open questions

Should the server compress revisions that nobody has opened for a year?

## Retention

Old revisions stay until somebody deletes the whole review. Nothing expires
on its own, so the file only grows.

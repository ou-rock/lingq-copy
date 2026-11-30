import Database from 'better-sqlite3';
import { measureSql } from '../logging';

function timed<Receiver, Args extends unknown[], Result>(
  operation: 'get' | 'all' | 'run',
  execute: (this: Receiver, ...args: Args) => Result,
) {
  return function (this: Receiver, ...args: Args): Result {
    return measureSql(operation, () => execute.apply(this, args));
  };
}

export class TimedDatabase extends Database {
  override prepare<Params extends unknown[] | {} = unknown[], Result = unknown>(
    source: string,
  ): Database.Statement<Params, Result> {
    const statement = measureSql('prepare', () => super.prepare<Params, Result>(source));
    // Keep the native statement so bind/pluck/raw and the database getter retain identity.
    // Resolve the request when the statement runs, including on later requests.
    statement.get = timed('get', statement.get);
    statement.all = timed('all', statement.all);
    statement.run = timed('run', statement.run);
    return statement;
  }

  override exec(source: string): this {
    return measureSql('exec', () => super.exec(source));
  }

  override pragma(source: string, options?: Database.PragmaOptions): unknown {
    return measureSql('pragma', () => super.pragma(source, options));
  }
}

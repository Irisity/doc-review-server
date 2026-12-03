import { describe, expect, it } from 'vitest';
import { dataDirPath as serverDataDirPath } from '../../server/src/data-dir';
import { dataDirPath } from './data-dir';

describe('dataDirPath', () => {
  it('uses DOC_REVIEW_DATA_DIR when it is set', () => {
    expect(dataDirPath({ DOC_REVIEW_DATA_DIR: '/somewhere' })).toBe('/somewhere');
  });

  it('defaults to the folder that the server uses', () => {
    expect(dataDirPath({})).toBe(serverDataDirPath({}));
  });
});

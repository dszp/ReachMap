import { demoSql } from '../tools/demo.ts';
import { serveCopy } from '../tools/local-db.ts';

export default () => serveCopy(demoSql(), 'test-results/demo-server.log');

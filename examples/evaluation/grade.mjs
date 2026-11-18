import { cases, gradeFixture } from './fixture.mjs';
import fs from 'node:fs';

const task = cases.find(task => task.id === process.argv[3]);
if (!task) throw new Error('알 수 없는 평가 과제');
const protectedFiles = new Map(JSON.parse(fs.readFileSync(0, 'utf8')).map(([file, content]) => [file, Buffer.from(content, 'base64')]));
console.log(JSON.stringify(await gradeFixture(process.argv[2], task, protectedFiles)));

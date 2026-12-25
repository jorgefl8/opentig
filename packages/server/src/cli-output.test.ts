import { expect, it } from 'vitest';
import { message, outputStyle, row, type OutputStyle } from './cli-output';

const printed = (style: Partial<OutputStyle>, ...rest: Parameters<typeof row> extends [unknown, ...infer Rest] ? Rest : never) => {
  const lines: string[] = [];
  row({ out: value => { lines.push(value); }, style: { color: false, unicode: true, columns: Infinity, ...style } }, ...rest);
  return lines.join('\n').split('\n');
};
const terminal = { isTTY: true, columns: 80, hasColors: () => true };

it('uses letters where a console has no check marks, and nothing special when it is not a terminal', () => {
  expect(outputStyle(terminal, {}, 'win32')).toEqual({ color: true, unicode: false, columns: 80 });
  expect(outputStyle(terminal, { WT_SESSION: 'id' }, 'win32').unicode).toBe(true);
  expect(outputStyle(terminal, { LANG: 'C' }, 'linux').unicode).toBe(false);
  expect(outputStyle(terminal, { TERM: 'linux', LANG: 'en_US.UTF-8' }, 'linux').unicode).toBe(false);
  expect(outputStyle({ ...terminal, isTTY: false } as never, { LANG: 'es_ES.UTF-8' }, 'linux')).toEqual({ color: false, unicode: true, columns: Infinity });
  expect(outputStyle(terminal, { LANG: 'C.UTF-8', NO_COLOR: '1' }, 'linux').color).toBe(false);
  // eslint-disable-next-line no-control-regex
  expect(printed({ unicode: false }, 'none', 'Service', 'saved in Settings → Web access…')[0]).toMatch(/^[\u0000-\u007f]+$/);
});

it('wraps under the detail, puts it below its name in a narrow window, and never breaks a command', () => {
  const command = "Fix it: opentig service install --port 6768 --home '/srv/a folder/with a long name'";
  expect(printed({ columns: 64 }, 'bad', 'Port', '6767 is in use by OpenTig, probably its desktop app, open now', command)).toEqual([
    '✗ Port       6767 is in use by OpenTig, probably its desktop',
    '             app, open now',
    `             ${command}`,
  ]);
  expect(printed({ columns: 40 }, 'bad', 'Port', '6767 is in use by another application', command)).toEqual([
    '✗ Port', '  6767 is in use by another application', `  ${command}`,
  ]);
  expect(message({ color: false, unicode: false, columns: 80 }, 'bad', `Could not start.\n${command}`)).toBe(`X  Could not start.\n   ${command}`);
});

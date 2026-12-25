import process from 'node:process';
import { styleText } from 'node:util';
import { cliInvocation, diagnostic } from './cli-errors';

/** What the terminal can show. */
export interface OutputStyle { color: boolean; unicode: boolean; columns: number }
export interface Output {
  out(value: string): void;
  style?: OutputStyle;
  /** Only in a terminal: names the step under way, until the next line is printed. */
  live?(text: string): void;
}
export type Mark = 'ok' | 'bad' | 'warn' | 'none' | '';

const PLAIN: OutputStyle = { color: false, unicode: true, columns: Infinity };
const MARKS = { ok: ['✓', 'OK', 'green'], bad: ['✗', 'X', 'red'], warn: ['!', '!', 'yellow'], none: ['–', '-', 'dim'] } as const;
const LABEL_WIDTH = 11;
const NARROW = 60;
/** A command to copy, after a colon and up to the end of its line. It is never broken in two, nor its characters replaced. */
const COMMAND = new RegExp(`(?<=: )(?:${escape(cliInvocation())}|opentig|npx|npm|gh|sudo) .+$`);

function escape(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** Consoles without the characters get letters, never empty boxes. */
export function outputStyle(stream: Pick<NodeJS.WriteStream, 'isTTY' | 'columns'> & { hasColors?(): boolean }, environment: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): OutputStyle {
  const terminal = stream.isTTY === true;
  const unicode = platform === 'win32'
    ? terminal && Boolean(environment.WT_SESSION || environment.TERM_PROGRAM === 'vscode' || environment.TERMINAL_EMULATOR === 'JetBrains-JediTerm' || environment.TERM?.startsWith('xterm'))
    : environment.TERM !== 'linux' && (platform === 'darwin' || /utf-?8/i.test(environment.LC_ALL || environment.LC_CTYPE || environment.LANG || ''));
  return { color: terminal && stream.hasColors?.() === true && !environment.NO_COLOR, unicode, columns: terminal && stream.columns ? stream.columns : Infinity };
}

function paint(style: OutputStyle, format: Parameters<typeof styleText>[0], text: string): string {
  return style.color ? styleText(format, text, { validateStream: false }) : text;
}

function lines(style: OutputStyle, text: string, width: number): string[] {
  const command = COMMAND.exec(text);
  if (command) return [`${text.slice(0, command.index)}${paint(style, 'bold', command[0])}`];
  const written = style.unicode ? text : text.replaceAll('…', '...').replaceAll('→', '>').replaceAll(/[–—]/g, '-');
  const result: string[] = [];
  let line = '';
  for (const word of written.split(' ')) {
    if (line && line.length + 1 + word.length > width) { result.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  return [...result, line];
}

function marked(style: OutputStyle, mark: Mark): string {
  if (!mark) return style.unicode ? ' ' : '  ';
  const [symbol, letters, color] = MARKS[mark];
  return paint(style, color, style.unicode ? symbol : letters.padEnd(2));
}

/** One checked or finished thing: its mark, its name and what was found, with anything to do about it below. */
export function row(io: Output, mark: Mark, label: string, detail: string, ...notes: string[]): void {
  const style = io.style ?? PLAIN;
  const symbol = style.unicode ? 2 : 3;
  const narrow = style.columns < NARROW;
  const margin = narrow ? symbol : symbol + LABEL_WIDTH;
  const width = style.columns - margin;
  const [first = '', ...rest] = lines(style, detail, width);
  const below = [...rest, ...notes.flatMap(note => lines(style, note, width))].map(line => `${' '.repeat(margin)}${line}`);
  const head = `${marked(style, mark)} `;
  io.out([...narrow ? [`${head}${label}`, `${' '.repeat(margin)}${first}`] : [`${head}${label.padEnd(LABEL_WIDTH)}${first}`], ...below].join('\n'));
}

/** What happened, and below it how to go on. */
export function message(style: OutputStyle | undefined, mark: Mark, text: string): string {
  const chosen = style ?? PLAIN;
  const margin = chosen.unicode ? 2 : 3;
  const [first = '', ...rest] = text.split('\n').flatMap((line, index) => {
    const wrapped = lines(chosen, line, chosen.columns - margin);
    return index === 0 ? wrapped.map(part => paint(chosen, 'bold', part)) : wrapped;
  });
  return [`${marked(chosen, mark)} ${first}`, ...rest.map(line => `${' '.repeat(margin)}${line}`)].join('\n');
}

export function failure(style: OutputStyle | undefined, error: unknown, mark: Mark = 'bad'): string {
  return message(style, mark, diagnostic(error));
}

/** A closing line, apart from the rows above it. */
export function closing(io: Output, ...text: string[]): void {
  const style = io.style ?? PLAIN;
  io.out(['', ...text.flatMap(line => lines(style, line, style.columns))].join('\n'));
}

/** The step under way in a terminal, on a line that the next one replaces. */
export function liveLine(stream: NodeJS.WriteStream, style: OutputStyle): { show(text: string): void; clear(): void } {
  const frames = style.unicode ? ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] : ['|', '/', '-', '\\'];
  let timer: NodeJS.Timeout | undefined;
  const clear = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = undefined;
    stream.write('\r\u001b[2K');
  };
  return { clear, show: (text) => {
    clear();
    let frame = 0;
    const draw = () => { stream.write(`\r\u001b[2K${paint(style, 'dim', `${frames[frame++ % frames.length]} ${text}`.slice(0, (stream.columns || 80) - 1))}`); };
    draw();
    timer = setInterval(draw, 120);
    timer.unref();
  } };
}

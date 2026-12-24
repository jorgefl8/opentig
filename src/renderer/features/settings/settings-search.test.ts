import { expect, it } from 'vitest';
import { searchSettings } from './settings-search';
import { SETTINGS_SECTIONS } from './settings-sections';

const find = (query: string, sections: Parameters<typeof searchSettings>[1] = SETTINGS_SECTIONS) => searchSettings(query, sections).map((entry) => entry.label);

it('puts the settings named like the query before those that only relate to it', () => {
  expect(find('font').slice(0, 2)).toEqual(['Interface font', 'Code font']);
  expect(find('font')).toContain('Text preview');
  expect(find('dark')).toEqual(['Theme']);
});

it('needs every word, in any order, and finds nothing for an empty query', () => {
  expect(find('access lan')).toEqual(['LAN access']);
  expect(find('lan banana')).toEqual([]);
  expect(find('   ')).toEqual([]);
});

it('leaves out the pages that are not offered', () => {
  expect(find('commit author', SETTINGS_SECTIONS.filter(({ id }) => id !== 'repository'))).toEqual([]);
});

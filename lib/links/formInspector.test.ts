import { describe, expect, it, vi } from 'vitest';
import { inspectLoginForms } from './formInspector';
import { parseFormSnapshot, PROTECTION_FORMS, parseProtectionRequest } from './protectionCenter';

const form = (action: string | null, method = 'post') => ({ action, method });
type FakeForm = ReturnType<typeof form>;
function documentWith(forms: (FakeForm | null)[], url = 'https://login.test/current', base = url) {
  const inputs = forms.map((owner) => ({
    type: 'password',
    form: owner,
    get value(): never {
      throw new Error('must never read the field value');
    },
    get name(): never {
      throw new Error('must never read field names');
    },
    matches: (): boolean => false,
    getClientRects: () => [{ width: 10, height: 10 }],
    checkVisibility: (): boolean => true,
  }));
  return {
    document: {
      URL: url,
      baseURI: base,
      getElementsByTagName: () => inputs,
      defaultView: {
        Element: {
          prototype: {
            getAttribute(this: FakeForm, key: 'action' | 'method') {
              return this[key];
            },
          },
        },
      },
    } as unknown as Document,
    inputs,
  };
}
describe('manual local form inspection', () => {
  it('counts unique password-bearing forms, resolves relative/empty actions, and exposes only counts', () => {
    const first = form('http://login.test/private?q=never#fragment');
    const { document } = documentWith([
      first,
      first,
      form('/submit'),
      form('https://sso.test/secret?token=never'),
      form(null),
      form('mailto:private@elsewhere.test'),
      form('http://excluded.test/secret'),
      form('/dialog', 'dialog'),
      null,
    ]);
    expect(inspectLoginForms(document, ['http://excluded.test'])).toEqual({
      ok: true,
      forms: 5,
      http: 1,
      crossOrigin: 2,
      unknown: 1,
      limited: false,
    });
  });
  it('resolves a relative action using the base URL, but empty action against the actual document', () => {
    const { document } = documentWith(
      [form('/submit'), form('')],
      'https://login.test/page',
      'https://sso.test/',
    );
    expect(inspectLoginForms(document, [])).toEqual({
      ok: true,
      forms: 2,
      http: 0,
      crossOrigin: 1,
      unknown: 0,
      limited: false,
    });
  });
  it('warns on HTTP document even if the declared action is HTTPS and skips hidden, disabled, or non-password inputs', () => {
    const { document, inputs } = documentWith(
      [form('https://login.test/submit'), form('/hidden'), form('/disabled'), form('/text')],
      'http://login.test/',
    );
    inputs[1]!.checkVisibility = () => false;
    inputs[2]!.matches = () => true;
    inputs[3]!.type = 'text';
    expect(inspectLoginForms(document, [])).toEqual({
      ok: true,
      forms: 1,
      http: 1,
      crossOrigin: 1,
      unknown: 0,
      limited: false,
    });
  });
  it('does not inspect an excluded or unsupported page, and limits iteration', () => {
    const { document } = documentWith(Array.from({ length: 60 }, () => form('/submit')));
    const read = vi.spyOn(document, 'getElementsByTagName');
    expect(inspectLoginForms(document, ['https://login.test'])).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    expect(inspectLoginForms(document, [])).toEqual({
      ok: true,
      forms: 40,
      http: 0,
      crossOrigin: 0,
      unknown: 0,
      limited: true,
    });
  });
  it('limits even repeated or non-password inputs to 500 candidates', () => {
    const { document, inputs } = documentWith(Array.from({ length: 501 }, () => null));
    Object.defineProperty(inputs[500]!, 'type', {
      get() {
        throw new Error('must not inspect the 501st input');
      },
    });
    expect(inspectLoginForms(document, [])).toEqual({
      ok: true,
      forms: 0,
      http: 0,
      crossOrigin: 0,
      unknown: 0,
      limited: true,
    });
  });
  it('allows only bounded tab-scoped manual requests and copies finite count projections', () => {
    const request = { type: PROTECTION_FORMS, tabId: 1, windowId: 2, origin: 'https://login.test' };
    expect(parseProtectionRequest(request)).toEqual(request);
    expect(
      parseProtectionRequest({ ...request, origin: 'https://login.test/path' }),
    ).toBeUndefined();
    const counts = { ok: true, forms: 2, http: 1, crossOrigin: 2, unknown: 0, limited: false };
    expect(parseFormSnapshot({ ...counts, path: 'secret', password: 'private' })).toEqual(counts);
    for (const patch of [
      { forms: 41 },
      { http: -1 },
      { crossOrigin: 3 },
      { unknown: 0.5 },
      { limited: 'no' },
      { ok: false },
    ])
      expect(parseFormSnapshot({ ...counts, ...patch })).toBeUndefined();
  });
});

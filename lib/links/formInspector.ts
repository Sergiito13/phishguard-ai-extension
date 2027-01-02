import { normalizeOrigin } from '../analysis/normalizeOrigin';
import { MAX_FORMS, type FormSnapshot } from './protectionCenter';

/** One explicit, top-document inspection of declared actions only. No values,
 * names, page text, submission, page mutations, or destination requests. */
export function inspectLoginForms(
  document: Document,
  exclusions: readonly string[],
): FormSnapshot | undefined {
  const page = normalizeOrigin(document.URL);
  if (!page.ok || exclusions.includes(page.origin) || !document.defaultView) return;
  const getAttribute = document.defaultView.Element.prototype.getAttribute;
  const inputs = document.getElementsByTagName('input');
  const seen = new Set<HTMLFormElement>();
  const result: FormSnapshot = {
    ok: true,
    forms: 0,
    http: 0,
    crossOrigin: 0,
    unknown: 0,
    limited: inputs.length > 500,
  };
  for (let i = 0; i < Math.min(500, inputs.length); i++) {
    const input = inputs[i];
    if (
      !input ||
      input.type !== 'password' ||
      input.matches(':disabled') ||
      !input.form ||
      seen.has(input.form) ||
      !input.getClientRects().length ||
      (input.checkVisibility
        ? !input.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        : document.defaultView.getComputedStyle(input).visibility !== 'visible')
    )
      continue;
    if (seen.size >= MAX_FORMS) {
      result.limited = true;
      break;
    }
    const form = input.form;
    seen.add(form);
    // Native accessor avoids named form controls shadowing getAttribute.
    if (getAttribute.call(form, 'method')?.toLowerCase() === 'dialog') continue;
    let destination: URL | undefined;
    const action = getAttribute.call(form, 'action');
    try {
      if ((action?.length ?? 0) <= 2048)
        destination = new URL(action || document.URL, document.baseURI);
    } catch {
      /* Invalid/unsupported action stays unknown. */
    }
    const origin = destination && normalizeOrigin(destination.href);
    if (origin && origin.ok && exclusions.includes(origin.origin)) continue;
    result.forms++;
    if (page.origin.startsWith('http:') || destination?.protocol === 'http:') result.http++;
    if (origin && origin.ok) {
      if (origin.origin !== page.origin) result.crossOrigin++;
    } else result.unknown++;
  }
  return result;
}

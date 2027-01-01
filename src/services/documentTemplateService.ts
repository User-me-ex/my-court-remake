import { DOCUMENT_TEMPLATES, getDocumentTemplate } from './documentTemplates';
import { addPageObject, createPageDoc } from './pageDocTools';

export interface TemplateCreateOutcome {
  ok: boolean;
  message: string;
  docId?: string;
}

/** Create a page document from a common draft template, filled with placeholders to replace. */
export const createDocumentFromTemplate = (args: Record<string, unknown>): TemplateCreateOutcome => {
  const query = String(args?.templateId ?? args?.templateName ?? args?.template ?? args?.name ?? '').trim();
  const template = getDocumentTemplate(query);
  if (!template) {
    return {
      ok: false,
      message: `Unknown template "${query}". Use one of: ${DOCUMENT_TEMPLATES.map((item) => `${item.id} (${item.name})`).join(', ')}.`,
    };
  }
  const title = String(args?.title ?? '').trim() || template.title;
  const caseTerm = String(args?.caseId ?? args?.caseName ?? '').trim();
  const created = createPageDoc({ title, ...(caseTerm ? { caseId: caseTerm } : {}) });
  if (!created.ok || !created.id) return { ok: false, message: created.message };
  const added = addPageObject({
    docId: created.id,
    page: 1,
    type: 'text',
    text: template.body,
    left: 72,
    top: 72,
    width: 640,
    fontSize: 15,
    fontFamily: 'Georgia',
    textColour: '#0f172a',
    align: 'left',
  });
  if (!added.ok) {
    return {
      ok: true,
      docId: created.id,
      message: `${created.message} The template text could not be added: ${added.message}`,
    };
  }
  return {
    ok: true,
    docId: created.id,
    message: `Created "${title}" from the ${template.name} template (id: ${created.id}). The placeholders in [square brackets] need to be filled in. Check the law, facts and form before use.`,
  };
};

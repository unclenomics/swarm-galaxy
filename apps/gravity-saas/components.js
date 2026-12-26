/**
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [content]
 */
export function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

/** @param {string} title @param {string} detail @param {string} tone */
export function panel(title, detail, tone) {
  const card = element('section', 'panel ' + tone);
  card.append(element('h2', '', title), element('p', '', detail));
  return card;
}

/** @param {string} title @param {string} detail */
export function heading(title, detail) {
  const header = element('header', 'page-heading');
  header.append(element('h1', '', title), element('p', '', detail));
  return header;
}

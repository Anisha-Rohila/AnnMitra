import axe from 'axe-core';

/**
 * Run axe on a container and return the violations (WCAG 2.2 A/AA rules). jsdom cannot
 * compute colour contrast, so that rule runs in the end-to-end tests in a real browser.
 * @param {Element} container
 */
export async function axeViolations(container) {
  const results = await axe.run(container, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    rules: { 'color-contrast': { enabled: false } },
  });
  return results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`);
}

import { visit } from 'unist-util-visit';
import { render } from 'pele';

/**
 * Remark plugin that renders ```mermaid fenced code blocks into inline,
 * CSS-themeable SVG at build time using Pele (github.com/obsidianmd/pele).
 *
 * Fails the build immediately if a diagram contains a syntax error.
 */
export default function remarkPeleMermaid() {
  return (tree, file) => {
    let index = 0;

    visit(tree, 'code', (node, nodeIndex, parent) => {
      if (!parent || nodeIndex === undefined || node.lang !== 'mermaid') {
        return;
      }

      index += 1;
      const slug = (file?.stem || 'doc').replace(/[^a-z0-9_-]/gi, '-');
      const idPrefix = `pele-${slug}-${index}-`;

      try {
        const { svg } = render(node.value, { idPrefix });
        parent.children[nodeIndex] = {
          type: 'html',
          value: `<figure class="puma-diagram" role="figure">${svg}</figure>`,
        };
      } catch (err) {
        const filePath = file?.path || 'unknown file';
        throw new Error(
          `[remark-pele-mermaid] Failed to render diagram #${index} in ${filePath}: ${err.message}`
        );
      }
    });
  };
}

import { parseMarkdown } from "../utils/markdown";

const inlineCodeClass = "px-1 rounded font-mono text-[12px]";
const inlineCodeStyle = { backgroundColor: "rgba(127, 127, 127, 0.16)" };

function renderInline(nodes, keyPrefix) {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case "text":
        return node.text;
      case "br":
        return <br key={key} />;
      case "code":
        return (
          <code key={key} className={inlineCodeClass} style={inlineCodeStyle}>
            {node.text}
          </code>
        );
      case "strong":
        return <strong key={key}>{renderInline(node.children, key)}</strong>;
      case "em":
        return <em key={key}>{renderInline(node.children, key)}</em>;
      case "link":
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noreferrer"
            className="underline"
            style={{ color: "#2f68ad" }}
            onClick={(event) => event.stopPropagation()}
          >
            {renderInline(node.children, key)}
          </a>
        );
      default:
        return null;
    }
  });
}

function Block({ block, index, compact }) {
  switch (block.type) {
    case "h": {
      const Tag = `h${block.level}`;
      const size = compact
        ? "m-0 font-semibold"
        : block.level === 1
          ? "text-base font-semibold mt-2 mb-1 first:mt-0"
          : block.level === 2
            ? "text-sm font-semibold mt-2 mb-1 first:mt-0"
            : "text-[13px] font-semibold mt-2 mb-1 first:mt-0";
      return (
        <Tag key={index} className={size}>
          {renderInline(block.children, `h${index}`)}
        </Tag>
      );
    }
    case "p":
      return (
        <p
          key={index}
          className={
            compact
              ? "m-0 whitespace-pre-wrap"
              : "mb-2 last:mb-0 whitespace-pre-wrap"
          }
        >
          {renderInline(block.children, `p${index}`)}
        </p>
      );
    case "ul":
      return (
        <ul
          key={index}
          className={
            compact
              ? "m-0 list-disc ps-4"
              : "list-disc ps-4 mb-2 last:mb-0 space-y-0.5"
          }
        >
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex}>
              {renderInline(item, `ul${index}-${itemIndex}`)}
            </li>
          ))}
        </ul>
      );
    case "ol":
      return (
        <ol
          key={index}
          className={
            compact
              ? "m-0 list-decimal ps-4"
              : "list-decimal ps-4 mb-2 last:mb-0 space-y-0.5"
          }
        >
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex}>
              {renderInline(item, `ol${index}-${itemIndex}`)}
            </li>
          ))}
        </ol>
      );
    case "quote":
      return (
        <blockquote
          key={index}
          className={
            compact
              ? "m-0 border-s-2 ps-2"
              : "mb-2 last:mb-0 border-s-2 ps-2 opacity-80"
          }
          style={{ borderColor: "#2f68ad" }}
        >
          {renderInline(block.children, `q${index}`)}
        </blockquote>
      );
    case "code":
      return (
        <pre
          key={index}
          className={
            compact
              ? `m-0 whitespace-pre-wrap ${inlineCodeClass}`
              : `mb-2 last:mb-0 p-2 overflow-x-auto whitespace-pre-wrap ${inlineCodeClass}`
          }
          style={inlineCodeStyle}
        >
          {block.text}
        </pre>
      );
    case "hr":
      return (
        <hr
          key={index}
          className={compact ? "my-1 border-color" : "my-2 border-color"}
        />
      );
    default:
      return null;
  }
}

export default function MarkdownView({ source, compact = false }) {
  const blocks = parseMarkdown(source);
  return (
    <div
      className={
        compact ? "break-words" : "text-sm leading-relaxed break-words"
      }
      style={compact ? { overflowWrap: "anywhere" } : undefined}
    >
      {blocks.map((block, index) => (
        <Block key={index} block={block} index={index} compact={compact} />
      ))}
    </div>
  );
}

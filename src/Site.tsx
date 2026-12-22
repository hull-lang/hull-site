import { createSignal, Show } from "solid-js";
import { hull } from "./type";

export function Mark() {
  return (
    <svg class="mark" viewBox="0 0 1000 1000" width="28" height="28" aria-hidden="true">
      <path fill="#83deff" d={hull[0]} />
      <path fill="#66f8d9" d={hull[1]} />
      <path fill="#66f8d9" d={hull[2]} />
      <path fill="#789aff" d={hull[3]} />
      <path fill="#789aff" d={hull[4]} />
    </svg>
  );
}

export function Brand() {
  return <a class="brand" href="/" aria-label="Hull home"><Mark />HULL</a>;
}

export function Links(props: { docs?: boolean }) {
  return (
    <nav class="links" aria-label="Resources">
      <a href="/docs" aria-current={props.docs ? "page" : undefined}>Docs</a>
      <a href="https://hull-lang.github.io/examples/">
        Examples
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3 13 13 3M4 3h9v9" stroke="currentColor" stroke-width="1.45" />
        </svg>
      </a>
      <a href="https://github.com/hull-lang">
        GitHub
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3 13 13 3M4 3h9v9" stroke="currentColor" stroke-width="1.45" />
        </svg>
      </a>
    </nav>
  );
}

const commands = ["npx skills add hull-lang/skills", "hull-vite init my-app"] as const;

export function Setup() {
  return (
    <div class="setup">
      {commands.map((text) => <Copy kind="command" text={text} />)}
    </div>
  );
}

type CopyTarget =
  | { kind: "command"; text: typeof commands[number] }
  | { kind: "prompt"; text: string; name: string; source: () => HTMLElement | undefined };

export function Copy(props: CopyTarget) {
  const [notice, setNotice] = createSignal("");
  let code: HTMLElement | undefined;
  async function copy() {
    try {
      await navigator.clipboard.writeText(props.text);
      setNotice("Copied");
    } catch {
      const target = props.kind === "command" ? code : props.source();
      if (!target) return;
      const range = document.createRange();
      range.selectNodeContents(target);
      const selection = getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      setNotice("Text selected");
    }
  }
  return (
    <div class={props.kind === "command" ? "terminal" : "copy-wrap"}>
      <button type="button" class={props.kind === "command" ? "command" : "copy"}
        aria-label={"Copy " + (props.kind === "command" ? props.text : "prompt for " + props.name)}
        onClick={copy} onBlur={() => setNotice("")}>
        <Show when={props.kind === "command"}>
          <span aria-hidden="true">$</span><code ref={code}>{props.text}</code>
        </Show>
        <svg width="18" height="18" viewBox="0 0 20 20" stroke="currentColor" fill="none" stroke-width="1.45" aria-hidden="true">
          <Show when={notice() === "Copied"} fallback={<><rect x="7" y="7" width="10" height="10" rx="2" /><path d="M12.5 5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v7A1.5 1.5 0 0 0 4 12.5h1" /></>}>
            <path d="m3 10 5 5 9-10" />
          </Show>
        </svg>
        <Show when={props.kind === "prompt"}>{notice() || "Copy prompt"}</Show>
      </button>
      <span class="sr" role="status">{notice()}</span>
    </div>
  );
}

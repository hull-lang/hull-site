import { createSignal, onSettled, Show } from "solid-js";
import { Docs } from "./Docs";
import { Landing } from "./Landing";
import { Brand, Links } from "./Site";

const isDocs = () => location.pathname === "/docs" || location.pathname.startsWith("/docs/");

export function App() {
  const [docs, setDocs] = createSignal(isDocs());

  onSettled(() => {
    const homeTitle = document.title;
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const restoration = history.scrollRestoration;
    history.scrollRestoration = "manual";
    const syncRoute = () => {
      const handbook = isDocs();
      setDocs(handbook);
      document.title = handbook ? "Hull Docs — Agent setup and live WebGPU examples" : homeTitle;
      if (canonical) canonical.href = "https://hull-lang.org" + (handbook ? "/docs" : "");
      if (!location.hash) window.scrollTo({ top: 0, behavior: "instant" });
    };
    const navigate = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (!(event.target instanceof Element)) return;
      const href = event.target.closest("a")?.getAttribute("href");
      if (href !== "/" && href !== "/docs") return;
      event.preventDefault();
      if (href !== location.pathname + location.search + location.hash) history.pushState(null, "", href);
      syncRoute();
    };
    syncRoute();
    document.addEventListener("click", navigate);
    window.addEventListener("popstate", syncRoute);
    return () => {
      document.removeEventListener("click", navigate);
      window.removeEventListener("popstate", syncRoute);
      history.scrollRestoration = restoration;
    };
  });

  return (
    <>
      <header class="masthead" data-docs={docs()}>
        <Brand />
        <Links docs={docs()} />
      </header>
      <Show when={docs()} fallback={<Landing />}><Docs /></Show>
    </>
  );
}

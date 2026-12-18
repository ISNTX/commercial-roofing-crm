import { useEffect, useState } from "react";

// Hash routes keep deep links working on `vite preview` (no server rewrites)
// without adding a router dependency. "#/customers/abc" -> ["customers", "abc"].
function parse(): { parts: string[]; query: URLSearchParams } {
  const raw = window.location.hash.replace(/^#\/?/, "");
  const [path, qs] = raw.split("?");
  return { parts: path.split("/").filter(Boolean), query: new URLSearchParams(qs || "") };
}

export function useRoute() {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const onChange = () => setRoute(parse());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

export function go(path: string) {
  window.location.hash = path.startsWith("/") ? path : `/${path}`;
}

// Address-bar routing: the query string holds the filter (an aisle, food or household, a search),
// so every view can be bookmarked, and the back button closes what was opened.

import { useCallback, useEffect, useState } from "react";

const readQuery = () => Object.fromEntries(new URLSearchParams(location.search));

export function useRouter() {
  const [query, setState] = useState(readQuery);

  useEffect(() => {
    const onPop = () => setState(readQuery());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  /** Changes the query string without a new history entry per keystroke when `replace`. */
  const setQuery = useCallback((patch: Record<string, string | undefined>, replace = false) => {
    setState((q0) => {
      const q = { ...q0 };
      for (const [k, v] of Object.entries(patch)) {
        // An empty search (q) keeps the search field open; other empty values are dropped.
        if (v === undefined || (v === "" && k !== "q")) delete q[k];
        else q[k] = v;
      }
      const search = new URLSearchParams(q).toString();
      history[replace ? "replaceState" : "pushState"](null, "", "/" + (search ? `?${search}` : ""));
      return q;
    });
    document.querySelector(".content")?.scrollTo(0, 0);
  }, []);

  return { query, setQuery };
}

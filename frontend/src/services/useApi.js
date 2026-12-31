import { useEffect, useState } from "react";
import { api } from "./api";

const RETRY_MS = 5000;

// Reads `path`, and reads it again when `version` changes, and every `everyMs` if given. A failed
// request is tried again by itself.
//   data       the newest answer, kept while a newer one is on its way
//   isCurrent  whether `data` is the answer to this path, and not to the one before it
//   error      set when the last request failed
export function useApi(path, { version, everyMs } = {}) {
  const [state, setState] = useState({});

  useEffect(() => {
    let stopped = false;
    let timer;
    const read = async () => {
      let wait = everyMs;
      try {
        const data = await api(path);
        if (!stopped) setState({ data, path });
      } catch (error) {
        if (!stopped) setState((old) => ({ ...old, error }));
        wait = RETRY_MS;
      }
      if (!stopped && wait) timer = setTimeout(read, wait);
    };
    read();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [path, version, everyMs]);

  return { data: state.data, error: state.error, isCurrent: state.path === path };
}

import { createContext, useContext, useLayoutEffect, useRef } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

type Command = () => void;
type Entry = Command | [title: string, run: Command] | false | undefined | null;
type Commands = Map<string, Command>;
export const DesktopMenu = createContext<Commands | null>(null);

// null disables a command; an empty title keeps its native label.
function sync(items: Record<string, string | null>) {
  if (Object.keys(items).length && isTauri())
    void invoke("update_menu", { items }).catch(console.error);
}

// Keep callbacks local to their controls. Only availability and label changes
// cross the native bridge, not every keystroke or selection update.
export function useMenuCommands(
  actions: Record<string, Entry>,
  owner?: Commands,
) {
  const context = useContext(DesktopMenu);
  const menu = owner ?? context;
  const active = useRef(new Map<string, string>());
  useLayoutEffect(() => {
    if (!menu) return;
    const changes: Record<string, string | null> = {};
    for (const id of active.current.keys()) {
      if (!actions[id]) {
        menu.delete(id);
        active.current.delete(id);
        changes[id] = null;
      }
    }
    for (const [id, entry] of Object.entries(actions)) {
      if (!entry) continue;
      const [title, run] = typeof entry === "function" ? ["", entry] : entry;
      menu.set(id, run);
      if (active.current.get(id) !== title) {
        active.current.set(id, title);
        changes[id] = title;
      }
    }
    sync(changes);
  });
  useLayoutEffect(() => {
    const items = active.current;
    return () => {
      if (!menu) return;
      const removed: Record<string, null> = {};
      for (const id of items.keys()) {
        menu.delete(id);
        removed[id] = null;
      }
      items.clear();
      sync(removed);
    };
  }, [menu]);
}

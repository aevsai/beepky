import { useState } from "react";
import { fireEvent, render, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { LocationPicker } from "./MobileBrowser";
import { mobileLibrary } from "./mobile-library";
import { defaultWorkspace } from "./Workspace";

test("Home loads expanded branches only, keeps nested disclosures, and targets their actual folders", async () => {
  const root = { id: "local/one", path: "Notes" };
  const source = mobileLibrary([]);
  const listing = {
    entries: [{ path: "Plans/Trip.md", directory: false }],
    truncated: false,
  };
  const browse = vi
    .spyOn(source, "browse")
    .mockImplementation(async (_, path) =>
      path
        ? listing
        : { entries: [{ path: "Plans", directory: true }], truncated: false },
    );
  source.pageIcon = async () => "🚋";
  source.title = async () => "Weekend trip";
  const drill = vi.fn();
  const create = vi.fn();
  const open = vi.fn();
  const refresh = vi.fn();
  function Home() {
    const [workspace, set] = useState({
      ...defaultWorkspace,
      docs: true,
      hideEmpty: false,
    });
    return (
      <LocationPicker
        workspace={workspace}
        update={(patch) => set({ ...workspace, ...patch })}
        locations={[root, { id: "git", path: "Docs", branch: "main" }]}
        source={source}
        browse={drill}
        openPage={open}
        newPage={create}
        pending={() => <button>Review changes</button>}
        icon={() => null}
        add={null}
        style={vi.fn()}
        up={vi.fn()}
        remove={vi.fn()}
        refresh={refresh}
      >
        {null}
      </LocationPicker>
    );
  }
  const view = render(<Home />);
  const button = (name: string) => view.getByRole("button", { name });
  expect(browse).not.toHaveBeenCalled();
  expect(button("Review changes")).toBeTruthy();
  expect(view.queryByLabelText("New note in Docs")).toBeNull();
  fireEvent.click(button("Notes"));
  const plans = await view.findByRole("button", { name: "Plans" });
  expect(browse).toHaveBeenCalledTimes(1);
  fireEvent.click(plans);
  const page = await view.findByRole("button", { name: "Weekend trip" });
  expect(within(page).getByText("🚋")).toBeTruthy();
  expect(browse).toHaveBeenLastCalledWith(root.id, "Plans", true, false);
  fireEvent.click(page);
  expect(open).toHaveBeenCalledWith({ root, path: "Plans/Trip.md", listing });
  fireEvent.click(button("Notes"));
  expect(view.queryByText("Weekend trip")).toBeNull();
  fireEvent.click(button("Notes"));
  await view.findByText("Weekend trip");
  fireEvent.click(button("New note in Plans"));
  expect(create).toHaveBeenCalledWith({ root, path: "Plans" });
  expect(drill).not.toHaveBeenCalled();
  fireEvent.click(button("Browse Plans"));
  expect(drill).toHaveBeenCalledWith({ root, path: "Plans" });
  browse.mockRejectedValueOnce(new Error("Offline"));
  fireEvent.click(button("Docs"));
  expect((await view.findByRole("alert")).textContent).toContain("Offline");
  expect(button("Weekend trip")).toBeTruthy();
  fireEvent.click(button("Retry"));
  expect(refresh).toHaveBeenCalledOnce();
  view.unmount();
});

import { LIST_SORTS, type ListSort } from "../../backend";
import { SORT_LABEL } from "../../lib/listView";
import { app, setListHeadings, setListSort, setOpenInSearch, setPaneWidths, setSiteIcons } from "../../state/app";
import { useStore } from "../../state/store";
import { Button } from "../ui/Button";
import { Select, Switch } from "../ui/Inputs";
import { Group, PageNote, Row } from "./parts";

/** How the vault opens and how the item list is ordered. Both are kept by the core with the other device settings. */
export function ListPage() {
  const openInSearch = useStore(app, (s) => s.device?.openInSearch === true);
  const sort = useStore(app, (s) => s.device?.listSort ?? "updated-desc");
  const headings = useStore(app, (s) => s.device?.listHeadings === true);
  const siteIcons = useStore(app, (s) => s.device?.siteIcons === true);
  const resized = useStore(app, (s) => (s.device?.sidebarWidth ?? s.device?.listWidth ?? null) !== null);
  return (
    <div className="flex flex-col gap-4">
      <PageNote>These apply to this device only. The search box, the order and the filters are also in the list itself.</PageNote>
      <Group title="Vault list" heading={false}>
        <Row title="Open in search" description="After the vault opens, the cursor is already in the search box. On a phone the keyboard comes up with it.">
          <Switch checked={openInSearch} onChange={(on) => void setOpenInSearch(on)} label="Open in search" />
        </Row>
        <Row title="Order" description="How items are sorted when you open the list. You can change it any time from the list.">
          <Select aria-label="Order" value={sort} onChange={(e) => void setListSort(e.target.value as ListSort)} className="w-auto">
            {LIST_SORTS.map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
          </Select>
        </Row>
        <Row title="Headings" description="Split the list into parts that follow the order: dates, first letters or types. Off, it is one plain list.">
          <Switch checked={headings} onChange={(on) => void setListHeadings(on)} label="Headings" />
        </Row>
        <Row title="Website icons" description="Show each website's own icon beside its login. Hexis asks that website for it, so the website sees your internet address. Nothing from your vault is sent, and the icons are kept encrypted.">
          <Switch checked={siteIcons} onChange={(on) => void setSiteIcons(on)} label="Website icons" />
        </Row>
        <Row title="Panel widths" description="On a larger screen, drag the edge beside the sidebar or the list to resize it. On a touch screen, hold the edge first.">
          <Button disabled={!resized} onClick={() => void setPaneWidths(null, null)}>Reset</Button>
        </Row>
      </Group>
    </div>
  );
}

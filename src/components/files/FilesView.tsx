import { Page } from "../shell/Page";
import { FileList } from "./FileList";

export function FilesView() {
  return (
    <Page title="Files" back wide subtitle="Images, PDFs, key files and documents, kept encrypted next to your passwords.">
      <FileList itemId={null} emptyText="No files yet. Add one and it is encrypted before it touches the disk." />
    </Page>
  );
}

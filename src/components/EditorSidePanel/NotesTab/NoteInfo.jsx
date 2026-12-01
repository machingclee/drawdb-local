import { Collapse } from "@douyinfe/semi-ui";
import NoteFields from "./NoteFields";

export default function NoteInfo({ data }) {
  return (
    <Collapse.Panel
      header={
        <div className="overflow-hidden text-ellipsis whitespace-nowrap">
          {data.title}
        </div>
      }
      itemKey={`${data.id}`}
      id={`scroll_note_${data.id}`}
    >
      <NoteFields data={data} />
    </Collapse.Panel>
  );
}

import { useState, useRef } from "react";
import { Button, Input, TextArea } from "@douyinfe/semi-ui";
import ColorPicker from "../ColorPicker";
import { IconDeleteStroked } from "@douyinfe/semi-icons";
import { Action, ObjectType, noteContentOffset } from "../../../data/constants";
import { useLayout, useNotes, useUndoRedo } from "../../../hooks";
import { useTranslation } from "react-i18next";

/**
 * The editable parts of a note: title, content and colour, plus delete. Shared
 * by the notes tab in the sidebar and the note edit drawer.
 */
export default function NoteFields({ data }) {
  const { layout } = useLayout();
  const { updateNote, deleteNote } = useNotes();
  const { setUndoStack, setRedoStack } = useUndoRedo();
  const { t } = useTranslation();
  const [editField, setEditField] = useState({});
  const initialColorRef = useRef(data.color);

  const handleColorPick = (color) => {
    setUndoStack((prev) => {
      let undoColor = initialColorRef.current;
      const lastColorChange = prev.findLast(
        (e) =>
          e.element === ObjectType.NOTE &&
          e.nid === data.id &&
          e.action === Action.EDIT &&
          e.redo?.color,
      );
      if (lastColorChange) {
        undoColor = lastColorChange.redo.color;
      }

      if (color === undoColor) return prev;

      const newStack = [
        ...prev,
        {
          action: Action.EDIT,
          element: ObjectType.NOTE,
          nid: data.id,
          undo: { color: undoColor },
          redo: { color: color },
          message: t("edit_note", {
            noteTitle: data.title,
            extra: "[color]",
          }),
        },
      ];
      return newStack;
    });
    setRedoStack([]);
  };

  const contentHeight = () => {
    const textarea = document.getElementById(`note_${data.id}`);
    if (!textarea) return data.height;
    textarea.style.height = "0";
    textarea.style.height = textarea.scrollHeight + "px";
    return textarea.scrollHeight + noteContentOffset;
  };

  return (
    <div>
      <div className="font-semibold mb-1">{t("title")}</div>
      <Input
        value={data.title}
        readonly={layout.readOnly}
        placeholder={t("title")}
        onChange={(value) => updateNote(data.id, { title: value })}
        onFocus={(e) => setEditField({ ...editField, title: e.target.value })}
        onBlur={(e) => {
          if (e.target.value === editField.title) return;
          setUndoStack((prev) => [
            ...prev,
            {
              action: Action.EDIT,
              element: ObjectType.NOTE,
              nid: data.id,
              undo: { title: editField.title },
              redo: { title: e.target.value },
              message: t("edit_note", {
                noteTitle: e.target.value,
                extra: "[title]",
              }),
            },
          ]);
          setRedoStack([]);
        }}
      />

      <div className="font-semibold mt-3 mb-1">{t("content")}</div>
      <TextArea
        placeholder={t("content")}
        value={data.content}
        autosize={{ minRows: 4, maxRows: 12 }}
        readonly={layout.readOnly}
        onChange={(value) => {
          updateNote(data.id, { content: value });
        }}
        onFocus={(e) =>
          setEditField({
            ...editField,
            content: e.target.value,
            height: data.height,
          })
        }
        onBlur={(e) => {
          if (e.target.value === editField.content) return;
          setUndoStack((prev) => [
            ...prev,
            {
              action: Action.EDIT,
              element: ObjectType.NOTE,
              nid: data.id,
              undo: { content: editField.content, height: editField.height },
              redo: { content: e.target.value, height: contentHeight() },
              message: t("edit_note", {
                noteTitle: data.title,
                extra: "[content]",
              }),
            },
          ]);
          setRedoStack([]);
        }}
      />

      <div className="flex items-center justify-between mt-3">
        <div className="flex items-center gap-2">
          <span className="font-semibold">{t("type_color")}</span>
          <ColorPicker
            usePopover={true}
            readOnly={layout.readOnly}
            value={data.color}
            onChange={(color) => updateNote(data.id, { color })}
            onColorPick={(color) => handleColorPick(color)}
          />
        </div>
        <Button
          type="danger"
          disabled={layout.readOnly}
          icon={<IconDeleteStroked />}
          onClick={() => deleteNote(data.id, true)}
          title={t("delete")}
        />
      </div>
    </div>
  );
}

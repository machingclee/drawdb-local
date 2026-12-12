import { Toast, Typography } from "@douyinfe/semi-ui";
import { revealExportDir } from "./exportFile";

export function notifyExportSuccess(result) {
  if (!result?.path) return;
  let toastId;
  toastId = Toast.success({
    duration: 6,
    content: (
      <span>
        Exported to{" "}
        <Typography.Text
          link
          underline
          onClick={() => {
            revealExportDir().catch(() => {});
            Toast.close(toastId);
          }}
        >
          export/{result.filename}
        </Typography.Text>
      </span>
    ),
  });
}

export function notifyExportError(error, fallbackMessage) {
  Toast.error(error?.error || error?.message || fallbackMessage);
}

import type { CaseRecord } from '../../types/case';
import { ConfirmDeleteDialog } from '../ui/ConfirmDeleteDialog';
import { formatCaseDate } from './caseUtils';

interface DeleteCaseDialogProps {
  target: CaseRecord | null;
  isLinkedBoard: boolean;
  onCancel: () => void;
  onConfirm: (id: string) => void;
}

export function DeleteCaseDialog({
  target,
  isLinkedBoard,
  onCancel,
  onConfirm,
}: DeleteCaseDialogProps) {
  return (
    <ConfirmDeleteDialog
      isOpen={target !== null}
      heading="Delete Case?"
      itemLabel={target?.name ?? null}
      itemMeta={target ? `Created ${formatCaseDate(target.createdAt)}` : null}
      description="Remove this case entry from your BeBoard case list."
      warningText={
        isLinkedBoard
          ? 'Your existing local 3D board data will not be deleted and remains safely preserved in local storage.'
          : 'This removes the case metadata entry from your local case list.'
      }
      iconVariant="warning"
      confirmLabel="Delete Case"
      confirmAriaLabel={target ? `Delete case ${target.name}` : 'Delete case'}
      cancelLabel="Cancel"
      cancelAriaLabel="Cancel deleting case"
      onCancel={onCancel}
      onConfirm={() => {
        if (target) onConfirm(target.id);
      }}
    />
  );
}

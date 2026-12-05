import { errorMessage } from '@jam-practice/core/errorMessage';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PencilIcon, PlayIcon, ShareIcon, TrashIcon } from '@/components/icons';
import { NameDialog } from '@/components/NameDialog';
import { SheetText } from '@/components/tool/ear';
import { ListIcon } from '@/components/tool/rhythm';
import { SettingChip } from '@/components/tool/SettingChip';
import { IconButton } from '@/components/ui';
import { formatDuration, formatRecordedAt } from '@/lib/recordings';
import { deleteTake, renameTake, shareTake, type TempoTakeEntry } from '@/lib/tempoMeterTakes';
import { useAppTheme } from '@/theme/ThemeProvider';

/**
 * Tempo Meter's takes as a chip above the display (like other tools' History), the website's
 * `TakesChip` for the phone: open one, rename, share or delete it. Kept on this phone only. (The
 * website's "Open a file" isn't here.)
 */
export function TakesChip({
  takes,
  openId,
  onOpen,
  onDeleted,
}: {
  takes: TempoTakeEntry[];
  /** The take open right now. */
  openId: string | null;
  onOpen: (take: TempoTakeEntry) => void;
  onDeleted: (id: string) => void;
}) {
  const { colors, derived } = useAppTheme();
  const [sheet, setSheet] = useState(false);
  const [renaming, setRenaming] = useState<TempoTakeEntry | null>(null);
  const [deleting, setDeleting] = useState<TempoTakeEntry | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const count = takes.length;

  return (
    <SettingChip
      Icon={ListIcon}
      label="Takes"
      value={count === 0 ? 'None yet' : `${count} take${count === 1 ? '' : 's'}`}
      open={sheet}
      onOpenChange={setSheet}
    >
      <SheetText>
        Takes are kept on this phone only. They aren&apos;t uploaded or saved to your account, and they go if the app is removed. Play one to see its tempo
        from start to end.
      </SheetText>
      {problem ? (
        <Text className="font-ui text-sm" style={{ color: colors.danger }}>
          {problem}
        </Text>
      ) : null}
      {count === 0 ? (
        <SheetText>No takes yet. Press Record to make one.</SheetText>
      ) : (
        <View>
          {takes.map((take, i) => {
            const isOpen = take.id === openId;
            return (
              <View
                key={take.id}
                className="flex-row items-center gap-2 py-1.5"
                style={i > 0 ? { borderTopWidth: 1, borderColor: derived.hairline } : undefined}
              >
                <Pressable
                  onPress={() => {
                    setSheet(false);
                    onOpen(take);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Play ${take.name} in Tempo Meter`}
                  android_ripple={{ color: colors['surface-hover'] }}
                  className="min-w-0 flex-1 flex-row items-center gap-3 overflow-hidden rounded-lg py-1"
                >
                  <View
                    className="h-9 w-9 items-center justify-center rounded-full"
                    style={{ backgroundColor: isOpen ? colors.accent : derived.fill }}
                  >
                    <PlayIcon color={isOpen ? colors['accent-foreground'] : colors.muted} size={18} />
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text numberOfLines={1} className="font-ui-semibold text-sm font-semibold" style={{ color: colors.foreground }}>
                      {take.name}
                    </Text>
                    <Text className="font-ui text-xs" style={{ color: colors.muted, fontVariant: ['tabular-nums'] }}>
                      {formatRecordedAt(take.added)} · {formatDuration(take.durationSec)}
                    </Text>
                  </View>
                </Pressable>
                <IconButton Icon={PencilIcon} label={`Rename ${take.name}`} size={36} onPress={() => setRenaming(take)} />
                <IconButton
                  Icon={ShareIcon}
                  label={`Share ${take.name}`}
                  size={36}
                  onPress={() => {
                    setProblem(null);
                    shareTake(take).catch((e) => setProblem(errorMessage(e, "Couldn't share the take.")));
                  }}
                />
                <IconButton Icon={TrashIcon} label={`Delete ${take.name}`} size={36} color={colors.danger} onPress={() => setDeleting(take)} />
              </View>
            );
          })}
        </View>
      )}
      <NameDialog
        visible={renaming !== null}
        title="Rename take"
        initialValue={renaming?.name ?? ''}
        onClose={() => setRenaming(null)}
        onSubmit={(name) => {
          if (renaming) void renameTake(renaming.id, name);
        }}
      />
      <ConfirmDialog
        visible={deleting !== null}
        title={`Delete ${deleting?.name ?? 'this take'}?`}
        message="It's deleted from this phone, and can't be brought back."
        confirmLabel="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const take = deleting;
          setDeleting(null);
          if (!take) return;
          onDeleted(take.id);
          void deleteTake(take.id);
        }}
      />
    </SettingChip>
  );
}

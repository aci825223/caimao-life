import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookMarked, Plus, RefreshCw, Trash2 } from 'lucide-react-native';
import { useToast } from '@/components/DynamicPillToast';
import { SpringBottomSheet } from '@/components/SpringBottomSheet';
import {
  Badge,
  Card,
  ChipGroup,
  Divider,
  EmptyState,
  IconButton,
  InfoNote,
  LoadingBlock,
  PageHeader,
  PillButton,
  SegmentedControl,
  TextField,
} from '@/components/ui';
import {
  addShelfBook,
  getLocalShelves,
  removeShelfBook,
  syncShelves,
  updateShelfBook,
} from '@/services/library';
import type { ShelfBook, ShelvesSnapshot, ShelfStatus } from '@/services/types';
import { usePreferences } from '@/state/PreferencesProvider';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, radius, space, text } from '@/theme/tokens';
import { formatMonthDay } from '@/utils/date';

const STATUS_LABEL: Record<ShelfStatus, string> = { want: '想读', reading: '在读', done: '已读' };
const STATUS_TONE: Record<ShelfStatus, 'neutral' | 'warning' | 'success'> = {
  want: 'neutral',
  reading: 'warning',
  done: 'success',
};

interface EditorForm {
  title: string;
  author: string;
  isbn: string;
  status: ShelfStatus;
  note: string;
}

const EMPTY_FORM: EditorForm = { title: '', author: '', isbn: '', status: 'want', note: '' };

export default function LibraryShelvesScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { prefs } = usePreferences();
  const { showToast } = useToast();

  const [snapshot, setSnapshot] = useState<ShelvesSnapshot | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [filter, setFilter] = useState<'all' | ShelfStatus>('all');

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ShelfBook | null>(null);
  const [form, setForm] = useState<EditorForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleting, setDeleting] = useState<ShelfBook | null>(null);
  const [removing, setRemoving] = useState(false);

  const loadLocal = useCallback(async (): Promise<{ ok: boolean; cached: ShelvesSnapshot | null }> => {
    try {
      const cached = await getLocalShelves();
      setSnapshot(cached);
      setLoaded(true);
      return { ok: true, cached };
    } catch (error) {
      setSnapshot(null);
      setLoaded(true);
      showToast({
        title: '读取个人书架失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
      return { ok: false, cached: null };
    }
  }, [showToast]);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      (async () => {
        const result = await loadLocal();
        // First run in demo mode: seed the shelf mirror with sample books.
        if (alive && result.ok && !result.cached && prefs.demoMode) {
          try {
            const fresh = await syncShelves();
            if (alive) setSnapshot(fresh);
          } catch {
            // seeding is best-effort
          }
        }
      })();
      return () => {
        alive = false;
      };
    }, [loadLocal, prefs.demoMode]),
  );

  const doSync = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const fresh = await syncShelves();
      setSnapshot(fresh);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({
        title: '个人书架已同步',
        detail: `${prefs.demoMode ? '演示数据' : '实网数据'} · ${fresh.books.length} 本图书`,
        tone: 'success',
      });
    } catch (error) {
      showToast({
        title: '书架同步失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    } finally {
      setSyncing(false);
    }
  }, [prefs.demoMode, showToast, syncing]);

  const books = snapshot?.books ?? [];
  const counts = useMemo(
    () => ({
      all: books.length,
      want: books.filter((b) => b.status === 'want').length,
      reading: books.filter((b) => b.status === 'reading').length,
      done: books.filter((b) => b.status === 'done').length,
    }),
    [books],
  );
  const visibleBooks = filter === 'all' ? books : books.filter((b) => b.status === filter);

  const filterOptions = [
    { value: 'all', label: `全部 ${counts.all}` },
    { value: 'want', label: `想读 ${counts.want}` },
    { value: 'reading', label: `在读 ${counts.reading}` },
    { value: 'done', label: `已读 ${counts.done}` },
  ];

  const openAdd = () => {
    Haptics.selectionAsync().catch(() => {});
    setEditing(null);
    setForm({ ...EMPTY_FORM, status: filter === 'all' ? 'want' : filter });
    setFormError(null);
    setEditorOpen(true);
  };

  const openEdit = (book: ShelfBook) => {
    Haptics.selectionAsync().catch(() => {});
    setEditing(book);
    setForm({
      title: book.title,
      author: book.author ?? '',
      isbn: book.isbn ?? '',
      status: book.status,
      note: book.note ?? '',
    });
    setFormError(null);
    setEditorOpen(true);
  };

  const submitEditor = async () => {
    if (saving) return;
    if (!form.title.trim()) {
      setFormError('请填写书名');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const input = {
        title: form.title,
        author: form.author,
        isbn: form.isbn,
        status: form.status,
        note: form.note,
      };
      const next = editing ? await updateShelfBook(editing.id, input) : await addShelfBook(input);
      setSnapshot(next);
      setEditorOpen(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({
        title: editing ? '图书信息已更新' : '已添加到个人书架',
        detail: `《${form.title.trim()}》· ${STATUS_LABEL[form.status]}`,
        tone: 'success',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '保存失败，请稍后重试';
      setFormError(message);
    } finally {
      setSaving(false);
    }
  };

  const confirmRemove = async () => {
    if (!deleting || removing) return;
    setRemoving(true);
    try {
      const next = await removeShelfBook(deleting.id);
      setSnapshot(next);
      setDeleting(null);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      showToast({ title: '已移出书架', detail: `《${deleting.title}》`, tone: 'success' });
    } catch (error) {
      setDeleting(null);
      showToast({
        title: '移出失败',
        detail: error instanceof Error ? error.message : '请稍后重试',
        tone: 'danger',
      });
    } finally {
      setRemoving(false);
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top + 6 }]}>
      <PageHeader
        title="个人书架"
        subtitle={`共 ${counts.all} 本 · 想读 ${counts.want} · 在读 ${counts.reading} · 已读 ${counts.done}`}
        right={
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <IconButton icon={RefreshCw} label="同步个人书架" onPress={() => void doSync()} disabled={syncing} />
            <IconButton icon={Plus} label="添加图书" variant="ink" onPress={openAdd} />
          </View>
        }
      />

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: insets.bottom + 28, paddingHorizontal: space.lg, paddingTop: space.sm }}
        showsVerticalScrollIndicator={false}
      >
        <ChipGroup
          scrollable
          options={filterOptions}
          value={filter}
          onChange={(next) => setFilter(next as 'all' | ShelfStatus)}
        />

        <View style={{ marginTop: space.lg }}>
          {!loaded ? (
            <Card>
              <LoadingBlock label="正在读取个人书架…" />
            </Card>
          ) : !snapshot ? (
            <Card>
              <EmptyState
                icon={BookMarked}
                title="还没有同步个人书架"
                description={
                  prefs.demoMode
                    ? '点右上角同步或添加图书开始整理书单。'
                    : '可在「设置 → 图书馆」绑定后同步，或直接添加本地图书。'
                }
                action={<PillButton label="添加第一本书" icon={Plus} onPress={openAdd} />}
              />
            </Card>
          ) : visibleBooks.length === 0 ? (
            <Card>
              <EmptyState
                icon={BookMarked}
                title={counts.all === 0 ? '书架还是空的' : `没有「${filter === 'all' ? '' : STATUS_LABEL[filter]}」状态的图书`}
                description="记录想读、在读或已读图书与笔记。"
                action={<PillButton label="添加图书" icon={Plus} variant="soft" onPress={openAdd} />}
              />
            </Card>
          ) : (
            <Card padded={false} style={{ paddingHorizontal: space.card }}>
              {visibleBooks.map((book, index) => (
                <View key={book.id}>
                  {index > 0 ? <Divider /> : null}
                  <View style={styles.bookRow}>
                    <Pressable
                      onPress={() => openEdit(book)}
                      accessibilityRole="button"
                      accessibilityLabel={`编辑《${book.title}》`}
                      style={({ pressed }) => [styles.bookMain, { opacity: pressed ? 0.62 : 1 }]}
                    >
                      <View
                        style={[
                          styles.statusRail,
                          {
                            backgroundColor:
                              book.status === 'done'
                                ? colors.success
                                : book.status === 'reading'
                                  ? colors.warning
                                  : colors.tick,
                          },
                        ]}
                      />
                      <View style={{ flex: 1 }}>
                        <View style={styles.titleRow}>
                          <Text style={[text.bodyStrong, { color: colors.ink, flexShrink: 1 }]} numberOfLines={2}>
                            {book.title}
                          </Text>
                          {book.localOnly ? <Badge label="本地" tone="neutral" /> : null}
                          <Badge label={STATUS_LABEL[book.status]} tone={STATUS_TONE[book.status]} />
                        </View>
                        <Text style={[text.meta, { color: colors.secondary, marginTop: 3 }]} numberOfLines={1}>
                          {book.author || '作者未详'}
                          {book.isbn ? ` · ISBN ${book.isbn}` : ''}
                        </Text>
                        {book.note ? (
                          <Text style={[text.meta, { color: colors.text, marginTop: 4 }]} numberOfLines={2}>
                            笔记：{book.note}
                          </Text>
                        ) : null}
                        <Text style={[text.micro, { color: colors.tertiary, marginTop: 5 }]}>
                          添加于 {formatMonthDay(new Date(book.addedAt))} · 点按编辑
                        </Text>
                      </View>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        setDeleting(book);
                      }}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`将《${book.title}》移出书架`}
                      style={({ pressed }) => [styles.deleteBtn, { opacity: pressed ? 0.5 : 1 }]}
                    >
                      <Trash2 size={18} color={colors.tertiary} strokeWidth={ICON_STROKE} />
                    </Pressable>
                  </View>
                </View>
              ))}
            </Card>
          )}
        </View>

        <InfoNote
          icon={BookMarked}
          style={{ marginTop: space.lg }}
          text="书架优先存本机；同步时仅追加远端新增，不会覆盖本地编辑。"
        />
      </ScrollView>

      {/* Add / edit sheet */}
      <SpringBottomSheet
        visible={editorOpen}
        onClose={() => (saving ? undefined : setEditorOpen(false))}
        title={editing ? '编辑图书' : '添加图书'}
        subtitle={editing ? '修改状态或阅读笔记' : '书单与笔记仅保存在本机'}
        detents={[0.72, 0.94]}
        initialDetent={0}
        footer={
          <PillButton
            label={editing ? '保存修改' : '添加到书架'}
            loading={saving}
            onPress={() => void submitEditor()}
          />
        }
      >
        <View style={{ gap: space.md }}>
          <TextField
            label="书名 *"
            value={form.title}
            onChangeText={(next) => {
              setForm((prev) => ({ ...prev, title: next }));
              if (formError) setFormError(null);
            }}
            placeholder="例如：置身事内：中国政府与经济发展"
            error={formError}
            autoCapitalize="none"
            maxLength={80}
          />
          <TextField
            label="作者"
            value={form.author}
            onChangeText={(next) => setForm((prev) => ({ ...prev, author: next }))}
            placeholder="例如：兰小欢"
            autoCapitalize="none"
            maxLength={60}
          />
          <TextField
            label="ISBN"
            value={form.isbn}
            onChangeText={(next) => setForm((prev) => ({ ...prev, isbn: next }))}
            placeholder="13 位 ISBN，可用于加载封面"
            keyboardType="number-pad"
            maxLength={17}
          />
          <View>
            <Text style={[text.metaStrong, { color: colors.secondary, marginBottom: 6 }]}>阅读状态</Text>
            <SegmentedControl
              options={[
                { value: 'want', label: '想读' },
                { value: 'reading', label: '在读' },
                { value: 'done', label: '已读' },
              ]}
              value={form.status}
              onChange={(next) => setForm((prev) => ({ ...prev, status: next }))}
            />
          </View>
          <TextField
            label="阅读笔记"
            value={form.note}
            onChangeText={(next) => setForm((prev) => ({ ...prev, note: next }))}
            placeholder="摘录一句喜欢的话，或记下读到第几章"
            multiline
            maxLength={140}
          />
        </View>
      </SpringBottomSheet>

      {/* Delete confirmation */}
      <SpringBottomSheet
        visible={deleting !== null}
        onClose={() => (removing ? undefined : setDeleting(null))}
        title="移出个人书架？"
        subtitle="仅移出本机书架，不影响图书馆借阅"
        detents={[0.48, 0.82]}
        initialDetent={0}
        footer={
          <View style={{ gap: space.sm }}>
            <PillButton label="确认移出" variant="danger" loading={removing} onPress={() => void confirmRemove()} />
            <PillButton label="取消" variant="soft" disabled={removing} onPress={() => setDeleting(null)} />
          </View>
        }
      >
        {deleting ? (
          <View style={[styles.deleteCard, { backgroundColor: colors.chip }]}>
            <Text style={[text.cardTitle, { color: colors.ink }]}>
              《{deleting.title}》
            </Text>
            <Text style={[text.meta, { color: colors.secondary, marginTop: 4 }]}>
              {deleting.author || '作者未详'}
              {deleting.note ? ` · 笔记：${deleting.note}` : ''}
            </Text>
          </View>
        ) : null}
      </SpringBottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  bookRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  bookMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingVertical: space.md,
  },
  statusRail: {
    width: 3,
    borderRadius: 2,
    alignSelf: 'stretch',
    minHeight: 44,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    justifyContent: 'space-between',
  },
  deleteBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: space.xs,
  },
  deleteCard: {
    borderRadius: radius.lg,
    padding: space.lg,
    marginTop: space.xs,
  },
});

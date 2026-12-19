import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookOpen, Library, Search, X } from 'lucide-react-native';
import { BookCoverCard } from '@/components/BookCoverCard';
import { SpringBottomSheet } from '@/components/SpringBottomSheet';
import {
  Badge,
  Card,
  ChipGroup,
  Divider,
  EmptyState,
  InfoNote,
  KeyValueRow,
  LoadingBlock,
  PageHeader,
  PillButton,
  TextField,
} from '@/components/ui';
import { LIBRARY_BRANCHES, getBookCopies, getHotwords, searchBooks } from '@/services/library';
import type { LibraryBook, LibraryCopy, LibrarySearchResult } from '@/services/types';
import { usePreferences } from '@/state/PreferencesProvider';
import { useTheme } from '@/theme/ThemeContext';
import { ICON_STROKE, radius, space, text } from '@/theme/tokens';
import { formatSyncTime } from '@/utils/date';

/**
 * Public OPAC book search — no login required. Queries & results are held in
 * component state only and are deliberately never persisted to disk.
 */
export default function LibrarySearchScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { prefs } = usePreferences();

  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [branch, setBranch] = useState<string>('全部');
  const [hotwords, setHotwords] = useState<string[]>([]);
  const [hotwordsReady, setHotwordsReady] = useState(false);
  const [result, setResult] = useState<LibrarySearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [detailBook, setDetailBook] = useState<LibraryBook | null>(null);
  const [copies, setCopies] = useState<LibraryCopy[] | null>(null);
  const [copiesLoading, setCopiesLoading] = useState(false);
  const [copiesError, setCopiesError] = useState<string | null>(null);
  const searchReqRef = useRef(0);
  const copiesReqRef = useRef(0);

  useEffect(() => {
    let alive = true;
    getHotwords()
      .then((words) => {
        if (alive) setHotwords(words);
      })
      .catch(() => {
        if (alive) setHotwords([]);
      })
      .finally(() => {
        if (alive) setHotwordsReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const runSearch = useCallback(async (rawQuery: string, targetBranch: string, page: number = 1, append: boolean = false) => {
    const reqId = ++searchReqRef.current;
    const q = rawQuery.trim();
    setQuery(q);
    setError(null);
    if (!q) {
      setResult(null);
      setLoading(false);
      setLoadingMore(false);
      return;
    }
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
      setLoadingMore(false);
    }
    try {
      const fresh = await searchBooks({ query: q, branch: targetBranch, page });
      if (searchReqRef.current !== reqId) return; // stale response — a newer query superseded this one
      setResult((prev) =>
        append && prev && fresh.page > 1
          ? {
              ...fresh,
              books: [...prev.books, ...fresh.books],
            }
          : fresh,
      );
      if (!append) Haptics.selectionAsync().catch(() => {});
    } catch (err) {
      if (searchReqRef.current !== reqId) return;
      const message = err instanceof Error ? err.message : '检索失败，请稍后重试';
      setError(message);
      if (!append) setResult(null);
    } finally {
      if (searchReqRef.current === reqId) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  const pickHotword = (word: string) => {
    setInput(word);
    void runSearch(word, branch, 1);
  };

  const pickBranch = (next: string) => {
    setBranch(next);
    if (query) void runSearch(query, next, 1);
  };

  const openBook = (book: LibraryBook) => {
    Haptics.selectionAsync().catch(() => {});
    const reqId = ++copiesReqRef.current;
    setDetailBook(book);
    setCopies(null);
    setCopiesError(null);
    setCopiesLoading(true);
    getBookCopies(book)
      .then((list) => {
        if (copiesReqRef.current !== reqId) return;
        setCopies(list);
      })
      .catch((err) => {
        if (copiesReqRef.current !== reqId) return;
        setCopies([]);
        setCopiesError(err instanceof Error ? err.message : '无法读取复本明细，请稍后重试');
      })
      .finally(() => {
        if (copiesReqRef.current === reqId) setCopiesLoading(false);
      });
  };

  const closeBook = () => {
    // Invalidate any in-flight copies request for the closed book.
    copiesReqRef.current += 1;
    setDetailBook(null);
    setCopiesLoading(false);
  };

  const hasMore = result ? result.books.length < result.total : false;

  return (
    <View style={[styles.root, { backgroundColor: colors.canvas, paddingTop: insets.top + 6 }]}>
      <PageHeader title="馆藏找书" subtitle="公开检索 · 免登录 · 记录不落盘" />

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: insets.bottom + 28, paddingHorizontal: space.lg, paddingTop: space.sm }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Search bar */}
        <View style={styles.searchRow}>
          <TextField
            value={input}
            onChangeText={setInput}
            placeholder="书名 / 作者 / ISBN / 索书号"
            autoCapitalize="none"
            style={{ flex: 1 }}
            right={
              input.length > 0 ? (
                <Pressable
                  onPress={() => {
                    searchReqRef.current += 1;
                    setInput('');
                    setQuery('');
                    setResult(null);
                    setError(null);
                    setLoading(false);
                    setLoadingMore(false);
                  }}
                  hitSlop={6}
                  style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                  accessibilityRole="button"
                  accessibilityLabel="清空搜索词"
                >
                  <X size={17} color={colors.tertiary} strokeWidth={ICON_STROKE} />
                </Pressable>
              ) : null
            }
          />
          <Pressable
            onPress={() => {
              void runSearch(input, branch, 1);
            }}
            disabled={loading}
            accessibilityRole="button"
            accessibilityLabel="检索馆藏"
            style={({ pressed }) => [
              styles.searchBtn,
              { backgroundColor: colors.ink, opacity: loading ? 0.5 : pressed ? 0.82 : 1 },
            ]}
          >
            <Search size={20} color={colors.onInk} strokeWidth={ICON_STROKE} />
          </Pressable>
        </View>
        {/* Hotwords */}
        {hotwords.length > 0 ? (
          <View style={{ marginTop: space.md }}>
            <Text style={[text.micro, { color: colors.secondary, fontWeight: '700', marginBottom: space.sm }]}>
              热门检索
            </Text>
            <ChipGroup
              scrollable
              options={hotwords.map((word) => ({ value: word, label: word }))}
              value={query}
              onChange={pickHotword}
            />
          </View>
        ) : hotwordsReady && !prefs.demoMode ? (
          <InfoNote
            icon={Library}
            style={{ marginTop: space.md }}
            text="热门词暂不可用，可直接输入关键词检索。"
          />
        ) : null}

        {/* Branch filter */}
        <View style={{ marginTop: space.md }}>
          <Text style={[text.micro, { color: colors.secondary, fontWeight: '700', marginBottom: space.sm }]}>
            分馆筛选
          </Text>
          <ChipGroup
            scrollable
            options={LIBRARY_BRANCHES.map((b) => ({ value: b, label: b }))}
            value={branch}
            onChange={pickBranch}
          />
        </View>

        {/* Results */}
        <View style={{ marginTop: space.lg }}>
          {loading ? (
            <Card>
              <LoadingBlock label={`正在检索「${query}」…`} />
            </Card>
          ) : error ? (
            <Card>
              <EmptyState
                icon={Library}
                title="检索没有成功"
                description={error}
                action={<PillButton label="重试" variant="soft" onPress={() => void runSearch(input, branch, 1)} />}
              />
            </Card>
          ) : result ? (
            result.books.length === 0 ? (
              <Card>
                <EmptyState
                  icon={BookOpen}
                  title="没有找到相关馆藏"
                  description="换个关键词或切换分馆再试试。也可以试试上方热门检索词。"
                />
              </Card>
            ) : (
              <>
                <View style={styles.resultMetaRow}>
                  <Text style={[text.meta, { color: colors.secondary, flex: 1 }]} numberOfLines={1}>
                    找到 {result.total} 种馆藏 · 已显示 {result.books.length} 种 ·{' '}
                    {result.source === 'demo' ? '演示数据' : '实时检索'} {formatSyncTime(result.searchedAt)}
                  </Text>
                </View>

                <View style={{ gap: space.md }}>
                  {result.books.map((book) => (
                    <Card key={book.id} padded={false} style={styles.bookCard}>
                      <Pressable
                        onPress={() => openBook(book)}
                        accessibilityRole="button"
                        accessibilityLabel={`${book.title}，${book.author}，${
                          book.available === null ? '可借数量未知' : `可借 ${book.available} 本`
                        }`}
                        style={({ pressed }) => [styles.bookRow, { opacity: pressed ? 0.7 : 1 }]}
                      >
                        <BookCoverCard
                          title={book.title}
                          author={book.author}
                          isbn={book.isbn}
                          coverUrl={book.coverUrl}
                          width={62}
                          allowRemoteCover={!prefs.demoMode}
                        />
                        <View style={{ flex: 1 }}>
                          <Text style={[text.cardTitle, { color: colors.ink }]} numberOfLines={2}>
                            {book.title}
                          </Text>
                          <Text style={[text.meta, { color: colors.text, marginTop: 3 }]} numberOfLines={1}>
                            {book.author || '作者未详'}
                            {book.publisher ? ` · ${book.publisher}` : ''}
                            {book.year ? ` · ${book.year}` : ''}
                          </Text>
                          <Text style={[text.micro, { color: colors.secondary, marginTop: 4 }]} numberOfLines={1}>
                            索书号 {book.callNumber ?? '—'} · {book.location ?? '馆藏地见详情'}
                          </Text>
                          <View style={{ marginTop: space.sm, flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                            <Badge
                              label={
                                book.available === null
                                  ? '可借数量未知'
                                  : book.available > 0
                                    ? `可借 ${book.available}${book.total !== null ? ` / ${book.total}` : ''}`
                                    : `已借完${book.total !== null ? ` 0 / ${book.total}` : ''}`
                              }
                              tone={book.available !== null && book.available > 0 ? 'success' : 'neutral'}
                              dot
                            />
                            {book.branches.length > 0 ? (
                              <Text style={[text.micro, { color: colors.tertiary }]} numberOfLines={1}>
                                {book.branches.join(' / ')}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                      </Pressable>
                    </Card>
                  ))}
                </View>

                {hasMore ? (
                  <PillButton
                    label={loadingMore ? '加载中…' : `加载更多（还有 ${result.total - result.books.length} 种）`}
                    variant="soft"
                    loading={loadingMore}
                    style={{ marginTop: space.md }}
                    onPress={() => void runSearch(query, branch, result.page + 1, true)}
                  />
                ) : null}
              </>
            )
          ) : (
            <Card>
              <EmptyState
                icon={Search}
                title="输入关键词开始找书"
                description="公开检索无需登录，搜索词与结果不落盘。"
              />
            </Card>
          )}
        </View>

        <InfoNote
          icon={Library}
          style={{ marginTop: space.lg }}
          text={prefs.demoMode ? '演示模式：当前为内置示例馆藏。' : '数据直连图书馆汇文 OPAC，检索记录不落盘。'}
        />
      </ScrollView>

      {/* Book copies sheet */}
      <SpringBottomSheet
        visible={detailBook !== null}
        onClose={closeBook}
        title="馆藏复本"
        subtitle={detailBook?.title}
        detents={[0.68, 0.93]}
        initialDetent={0}
        footer={<PillButton label="关闭" variant="soft" onPress={closeBook} />}
      >
        {detailBook ? (
          <>
            <View style={styles.detailHead}>
              <BookCoverCard
                title={detailBook.title}
                author={detailBook.author}
                isbn={detailBook.isbn}
                coverUrl={detailBook.coverUrl}
                width={84}
                allowRemoteCover={!prefs.demoMode}
              />
              <View style={{ flex: 1 }}>
                <Text style={[text.cardTitle, { color: colors.ink }]} numberOfLines={2}>
                  {detailBook.title}
                </Text>
                <Text style={[text.meta, { color: colors.secondary, marginTop: 4 }]} numberOfLines={2}>
                  {detailBook.author || '作者未详'}
                  {detailBook.publisher ? `\n${detailBook.publisher}${detailBook.year ? ` · ${detailBook.year}` : ''}` : ''}
                </Text>
                <View style={{ flexDirection: 'row', gap: 6, marginTop: space.sm, flexWrap: 'wrap' }}>
                  <Badge
                    label={
                      detailBook.available === null
                        ? '可借数量未知'
                        : detailBook.available > 0
                          ? `可借 ${detailBook.available} 本`
                          : '暂时全部借出'
                    }
                    tone={detailBook.available !== null && detailBook.available > 0 ? 'success' : 'neutral'}
                    dot
                  />
                </View>
              </View>
            </View>

            {detailBook.summary ? (
              <Text style={[text.body, { color: colors.text, marginTop: space.md }]}>{detailBook.summary}</Text>
            ) : null}

            <View style={{ marginTop: space.md }}>
              <KeyValueRow label="书名" value={detailBook.title} />
              <KeyValueRow label="ISBN" value={detailBook.isbn ?? '—'} />
              <KeyValueRow label="索书号" value={detailBook.callNumber ?? '—'} />
              <KeyValueRow label="馆藏地" value={detailBook.location ?? '—'} />
              <KeyValueRow label="馆藏分馆" value={detailBook.branches.join('、') || '—'} />
            </View>

            <Divider style={{ marginVertical: space.md }} />

            <Text style={[text.metaStrong, { color: colors.secondary, marginBottom: space.sm }]}>
              复本明细{copies ? `（${copies.length} 册）` : ''}
            </Text>
            {copiesLoading ? (
              <LoadingBlock label="正在读取复本信息…" />
            ) : copiesError ? (
              <InfoNote icon={Library} tone="warning" text={copiesError} />
            ) : copies && copies.length > 0 ? (
              <View style={{ gap: space.sm }}>
                {copies.map((copy) => (
                  <View key={copy.barcode} style={[styles.copyRow, { backgroundColor: colors.chip }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={[text.metaStrong, { color: colors.ink, fontVariant: ['tabular-nums'] }]}>
                        条码 {copy.barcode}
                      </Text>
                      <Text style={[text.micro, { color: colors.secondary, marginTop: 2 }]} numberOfLines={1}>
                        {copy.location}
                      </Text>
                    </View>
                    <Badge
                      label={
                        copy.status === 'available'
                          ? '在馆可借'
                          : copy.status === 'loaned'
                            ? '已借出'
                            : copy.status === 'reading'
                              ? '阅览中'
                              : '状态未知'
                      }
                      tone={copy.status === 'available' ? 'success' : copy.status === 'reading' ? 'warning' : 'neutral'}
                    />
                  </View>
                ))}
              </View>
            ) : (
              <Text style={[text.meta, { color: colors.secondary }]}>暂无可显示的复本明细。</Text>
            )}
          </>
        ) : null}
      </SpringBottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  searchBtn: {
    width: 48,
    height: 48,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: space.sm,
  },
  bookCard: {
    paddingHorizontal: space.md,
    paddingVertical: space.md,
  },
  bookRow: {
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'flex-start',
  },
  detailHead: {
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'flex-start',
  },
  copyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});

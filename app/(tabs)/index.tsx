import { textInputStyle } from '@/lib/styles';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  Alert,
  Platform,
  useWindowDimensions,
} from 'react-native';

import { LegendList } from '@legendapp/list';
import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { useFocusEffect, router } from 'expo-router';
import * as Sentry from '@sentry/react-native';
import { supabase } from '@/lib/supabase';
import { usage } from '@/lib/usage';
import { haptics } from '@/lib/haptics';
import { type RecipeWithJoins, type BrewMethod, BREW_METHOD_LABELS } from '@/lib/types';
import { Constants } from '@/lib/database.types';
import { RecipeCard } from '@/components/RecipeCard';
import { RecipeCardSkeleton } from '@/components/RecipeCardSkeleton';
import { Skeleton } from '@/components/Skeleton';

const BREW_METHODS = [...Constants.public.Enums.brew_method];

// ─── Hooks ────────────────────────────────────────────────────────────────────

/**
 * Backer badges for the authors currently loaded into the feed.
 *
 * This used to fetch every backer profile in the database on each mount of the
 * Explore tab, so the read scaled with the backer population rather than with
 * what is on screen — for a badge on a card. It now resolves only authors it
 * has not seen before, which bounds each query by the page size and keeps the
 * `.in()` predicate short enough to stay well inside URL limits. See VEL-79.
 *
 * Joining backer_tier onto the recipes query would be tidier and the ticket
 * suggested it, but recipes.user_id and profiles.user_id both reference
 * auth.users and there is no foreign key between the two tables, so PostgREST
 * cannot embed one from the other.
 */
function useBackerIds(recipes: RecipeWithJoins[]) {
  const [backerIds, setBackerIds] = useState<Set<string>>(new Set());
  // Authors already looked up, backer or not, so each is queried once for the
  // life of the screen. Not state: changing it must not trigger a render.
  const resolvedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    // user_id is nullable: recipes outlive their author (ON DELETE SET NULL),
    // so an orphaned recipe has no profile to look up.
    const authorIds = recipes.flatMap((r) => (r.user_id ? [r.user_id] : []));
    const unresolved = [...new Set(authorIds)].filter((id) => !resolvedRef.current.has(id));
    if (unresolved.length === 0) return;
    for (const id of unresolved) resolvedRef.current.add(id);

    let cancelled = false;
    supabase
      .from('profiles')
      .select('user_id')
      .in('user_id', unresolved)
      .not('backer_tier', 'is', null)
      .then(({ data }) => {
        if (cancelled || !data?.length) return;
        setBackerIds((prev) => {
          const next = new Set(prev);
          for (const row of data) next.add(row.user_id);
          return next;
        });
      });
    return () => {
      cancelled = true;
    };
  }, [recipes]);

  return backerIds;
}

function useUserContext() {
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [myGrinderId, setMyGrinderId] = useState<string[]>([]);

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) return;
      setCurrentUserId(user.id);

      // Bounded by how much gear the user owns, so it can stay as-is. The
      // upvote read that used to sit alongside it moved to useUpvotedIds —
      // it grew with everything the user had ever upvoted. See VEL-103.
      const { data } = await supabase
        .from('user_grinders')
        .select('grinder_id')
        .eq('user_id', user.id);

      setMyGrinderId((data ?? []).map((r) => r.grinder_id));
    });
  }, []);

  return { currentUserId, myGrinderId };
}

// PostgREST serialises .in() lists into the URL at roughly 38 chars per uuid,
// so the list is chunked to keep every request comfortably inside header
// limits no matter how far the user has scrolled.
const UPVOTE_LOOKUP_CHUNK = 200;

async function fetchUpvotedAmong(userId: string, recipeIds: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < recipeIds.length; i += UPVOTE_LOOKUP_CHUNK) {
    const { data } = await supabase
      .from('recipe_upvotes')
      .select('recipe_id')
      .eq('user_id', userId)
      .in('recipe_id', recipeIds.slice(i, i + UPVOTE_LOOKUP_CHUNK));
    for (const row of data ?? []) found.add(row.recipe_id);
  }
  return found;
}

/**
 * Which of the currently-loaded recipes the user has upvoted.
 *
 * Previously this loaded every upvote the user had ever cast — once on mount
 * and again on every focus — to decide the state of the ~50 visible cards. That
 * read grew with user activity while the thing it fed was bounded by page size,
 * and silently truncated at PostgREST's 1000-row cap, after which older upvotes
 * rendered as un-upvoted. See VEL-103.
 *
 * Reconciling on focus (rather than only topping up) is deliberate: an upvote
 * can be added or removed on the recipe detail screen, so returning to the feed
 * has to be able to clear state as well as set it.
 */
function useUpvotedIds(recipeIds: string[], currentUserId: string | null) {
  const [upvotedIds, setUpvotedIds] = useState<Set<string>>(new Set());
  const key = recipeIds.join(',');

  useFocusEffect(
    useCallback(() => {
      if (!currentUserId || !key) return;
      const ids = key.split(',');
      let cancelled = false;
      fetchUpvotedAmong(currentUserId, ids).then((found) => {
        if (cancelled) return;
        setUpvotedIds((prev) => {
          const next = new Set(prev);
          for (const id of ids) {
            if (found.has(id)) next.add(id);
            else next.delete(id);
          }
          return next;
        });
      });
      return () => {
        cancelled = true;
      };
      // `key` stands in for recipeIds so the effect re-runs when the loaded set
      // actually changes, not on every new array identity.
    }, [currentUserId, key]),
  );

  return { upvotedIds, setUpvotedIds };
}

export type SortMode = 'trending' | 'top' | 'new';

function useRecipes(myGrinderId: string[]) {
  const [recipes, setRecipes] = useState<RecipeWithJoins[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState<BrewMethod | null>(null);
  const [myGearOnly, setMyGearOnly] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('top');
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(null);

  // Held in a ref so an async grinder fetch on app start doesn't invalidate
  // buildQuery → fetchRecipes → useEffect → setLoading(true), which would
  // hide already-rendered cards and re-fetch them. We only need the current
  // value at call time.
  const myGrinderIdRef = useRef<string[]>(myGrinderId);
  useEffect(() => {
    myGrinderIdRef.current = myGrinderId;
  }, [myGrinderId]);

  const PAGE_SIZE = 50;

  const buildQuery = useCallback(
    async (searchText: string, offset: number) => {
      let q = supabase
        .from('recipes')
        .select(
          `
        *,
        grinder:grinders(brand, model, verified, burr_type, adjustment_type),
        bean:beans(name, roaster, origin, process, roast_level),
        brew_machine:brew_machines(brand, model, machine_type, verified)
      `,
        )
        .range(offset, offset + PAGE_SIZE - 1);

      if (sortMode === 'new') {
        q = q.order('created_at', { ascending: false });
      } else {
        q = q.order('upvotes', { ascending: false }).order('created_at', { ascending: false });
      }

      if (sortMode === 'trending') {
        const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        q = q.gte('created_at', since);
      }

      if (methodFilter) q = q.eq('brew_method', methodFilter);
      if (myGearOnly && myGrinderIdRef.current.length) {
        q = q.in('grinder_id', myGrinderIdRef.current);
      }

      if (searchText.trim()) {
        const term = `%${searchText.trim()}%`;
        const [grindersRes, beansRes, machinesRes] = await Promise.all([
          supabase.from('grinders').select('id').or(`brand.ilike.${term},model.ilike.${term}`),
          supabase.from('beans').select('id').or(`name.ilike.${term},roaster.ilike.${term}`),
          supabase.from('brew_machines').select('id').or(`brand.ilike.${term},model.ilike.${term}`),
        ]);

        const grinderIds = (grindersRes.data ?? []).map((r) => r.id);
        const beanIds = (beansRes.data ?? []).map((r) => r.id);
        const machineIds = (machinesRes.data ?? []).map((r) => r.id);

        const orFilters: string[] = [];
        if (grinderIds.length) orFilters.push(`grinder_id.in.(${grinderIds.join(',')})`);
        if (beanIds.length) orFilters.push(`bean_id.in.(${beanIds.join(',')})`);
        if (machineIds.length) orFilters.push(`brew_machine_id.in.(${machineIds.join(',')})`);

        const matchingMethods = BREW_METHODS.filter((m) =>
          BREW_METHOD_LABELS[m].toLowerCase().includes(searchText.toLowerCase()),
        );
        if (matchingMethods.length) orFilters.push(`brew_method.in.(${matchingMethods.join(',')})`);

        if (!orFilters.length) return null;
        q = q.or(orFilters.join(','));
      }

      return q;
    },
    [sortMode, methodFilter, myGearOnly],
  );

  const fetchRecipes = useCallback(
    async (searchText = search) => {
      const q = await buildQuery(searchText, 0);
      if (!q) {
        setRecipes([]);
        setHasMore(false);
        setError(null);
        return;
      }
      const { data, error } = await q;
      if (error) {
        setError(error.message);
        return;
      }
      const results = data as RecipeWithJoins[];
      setRecipes(results);
      setHasMore(results.length === PAGE_SIZE);
      setError(null);
    },
    [buildQuery, search],
  );

  const fetchMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    const q = await buildQuery(search, recipes.length);
    if (q) {
      const { data } = await q;
      if (data) {
        const next = data as RecipeWithJoins[];
        setRecipes((prev) => [...prev, ...next]);
        setHasMore(next.length === PAGE_SIZE);
      }
    }
    setLoadingMore(false);
  }, [buildQuery, search, recipes.length, loadingMore, hasMore]);

  useEffect(() => {
    setHasMore(true);
    setLoading(true);
    fetchRecipes().finally(() => setLoading(false));
  }, [fetchRecipes]);

  async function handleRefresh() {
    setRefreshing(true);
    await fetchRecipes();
    setRefreshing(false);
  }

  function handleSearchChange(text: string) {
    setSearch(text);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => fetchRecipes(text), 300);
  }

  return {
    recipes,
    setRecipes,
    loading,
    refreshing,
    loadingMore,
    hasMore,
    error,
    search,
    sortMode,
    methodFilter,
    myGearOnly,
    setSortMode,
    setMethodFilter,
    setMyGearOnly,
    fetchMore,
    handleRefresh,
    handleSearchChange,
  };
}

// ─── Explore screen ───────────────────────────────────────────────────────────

export default function ExploreScreen() {
  const { width } = useWindowDimensions();
  const isWeb = Platform.OS === 'web';
  const isWide = width >= 768;
  const numColumns = (isWeb || isWide) && width >= 900 ? 2 : 1;

  const { currentUserId, myGrinderId } = useUserContext();
  const {
    recipes,
    setRecipes,
    loading,
    refreshing,
    loadingMore,
    error,
    search,
    sortMode,
    methodFilter,
    myGearOnly,
    setSortMode,
    setMethodFilter,
    setMyGearOnly,
    fetchMore,
    handleRefresh,
    handleSearchChange,
  } = useRecipes(myGrinderId);
  const backerIds = useBackerIds(recipes);
  const recipeIds = useMemo(() => recipes.map((r) => r.id), [recipes]);
  const { upvotedIds, setUpvotedIds } = useUpvotedIds(recipeIds, currentUserId);

  // LegendList memoises rows, so a row will not re-render just because the
  // screen did. Both of these sets are populated by a request that resolves
  // after the first paint — upvote state and backer badges — so without
  // extraData the rows keep their initial "not upvoted / not a backer" render
  // forever. Memoised on the sets themselves, which are replaced only when
  // their contents actually change, so this does not defeat the memoisation.
  const listExtraData = useMemo(() => ({ upvotedIds, backerIds }), [upvotedIds, backerIds]);

  // ── Upvote ─────────────────────────────────────────────────────────────────

  async function toggleUpvote(recipeId: string) {
    if (!currentUserId) return;
    haptics.medium();

    const hasUpvoted = upvotedIds.has(recipeId);

    // Optimistic update
    setUpvotedIds((prev) => {
      const next = new Set(prev);
      if (hasUpvoted) {
        next.delete(recipeId);
      } else {
        next.add(recipeId);
      }
      return next;
    });
    setRecipes((prev) =>
      prev.map((r) =>
        r.id === recipeId ? { ...r, upvotes: r.upvotes + (hasUpvoted ? -1 : 1) } : r,
      ),
    );

    if (hasUpvoted) {
      const { error } = await supabase
        .from('recipe_upvotes')
        .delete()
        .eq('recipe_id', recipeId)
        .eq('user_id', currentUserId);
      if (error) {
        Sentry.captureException(error, {
          tags: { feature: 'upvote', stage: 'remove', surface: 'feed' },
          extra: { recipeId, userId: currentUserId },
        });
        haptics.error();
        setUpvotedIds((prev) => new Set(prev).add(recipeId));
        setRecipes((prev) =>
          prev.map((r) => (r.id === recipeId ? { ...r, upvotes: r.upvotes + 1 } : r)),
        );
        Alert.alert('Error', 'Failed to remove upvote. Please try again.');
      }
    } else {
      const { error } = await supabase
        .from('recipe_upvotes')
        .insert({ recipe_id: recipeId, user_id: currentUserId });
      if (error) {
        Sentry.captureException(error, {
          tags: { feature: 'upvote', stage: 'add', surface: 'feed' },
          extra: { recipeId, userId: currentUserId },
        });
        haptics.error();
        setUpvotedIds((prev) => {
          const next = new Set(prev);
          next.delete(recipeId);
          return next;
        });
        setRecipes((prev) =>
          prev.map((r) => (r.id === recipeId ? { ...r, upvotes: r.upvotes - 1 } : r)),
        );
        Alert.alert('Error', 'Failed to upvote. Please try again.');
      } else {
        usage?.capture('recipe upvoted', {});
      }
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <View className="flex-1 bg-latte-50 dark:bg-ristretto-900">
      {/* Header */}
      <View className={`px-4 pb-3 gap-3 ${isWeb || isWide ? 'pt-8' : 'pt-16'}`}>
        {!isWeb && !isWide && (
          <View>
            <Text className="text-harvest-600 dark:text-crema-300 text-2xl mb-1 font-display-bold">
              Caliburr
            </Text>
            <Text className="text-latte-600 dark:text-latte-500 text-sm">
              Dial in your perfect cup.
            </Text>
          </View>
        )}

        {/* Search */}
        <TextInput
          className="bg-oat-100 dark:bg-ristretto-800 border border-latte-200 dark:border-ristretto-700 rounded-xl px-4 py-3 text-latte-950 dark:text-latte-100 text-sm"
          style={textInputStyle}
          placeholder="Search grinder, bean, method..."
          placeholderTextColor="#6e5a47"
          value={search}
          onChangeText={handleSearchChange}
          clearButtonMode="while-editing"
        />

        {/* Sort mode + My Gear */}
        <View className="flex-row gap-2 flex-wrap">
          {(['top', 'trending', 'new'] as const).map((mode) => (
            <TouchableOpacity
              key={mode}
              onPress={() => setSortMode(mode)}
              className={`px-3 py-1.5 rounded-full border ${
                sortMode === mode
                  ? 'bg-harvest-500 border-harvest-500'
                  : 'border-latte-200 dark:border-ristretto-700'
              }`}
            >
              <Text
                className={`text-xs font-medium capitalize ${sortMode === mode ? 'text-white' : 'text-latte-700 dark:text-latte-400'}`}
              >
                {mode === 'trending' ? '🔥 Trending' : mode === 'top' ? '▲ Top' : '✦ New'}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity
            onPress={() => setMyGearOnly((v) => !v)}
            accessibilityLabel={myGearOnly ? 'My Gear filter on' : 'My Gear filter off'}
            accessibilityRole="button"
            className={`px-3 py-1.5 rounded-full border ${
              myGearOnly
                ? 'bg-harvest-500 border-harvest-500'
                : 'border-latte-200 dark:border-ristretto-700'
            }`}
          >
            <Text
              className={`text-xs font-medium ${myGearOnly ? 'text-white' : 'text-latte-700 dark:text-latte-400'}`}
            >
              ⚙ My Gear
            </Text>
          </TouchableOpacity>
        </View>

        {/* Method filter chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          <TouchableOpacity
            onPress={() => setMethodFilter(null)}
            accessibilityLabel={methodFilter === null ? 'All methods, selected' : 'All methods'}
            accessibilityRole="button"
            className={`px-3 py-1.5 rounded-full border ${
              methodFilter === null
                ? 'bg-harvest-500 border-harvest-500'
                : 'border-latte-200 dark:border-ristretto-700'
            }`}
          >
            <Text
              className={`text-xs font-medium ${methodFilter === null ? 'text-white' : 'text-latte-700 dark:text-latte-400'}`}
            >
              All
            </Text>
          </TouchableOpacity>
          {BREW_METHODS.map((method) => (
            <TouchableOpacity
              key={method}
              onPress={() => setMethodFilter(methodFilter === method ? null : method)}
              accessibilityLabel={
                methodFilter === method
                  ? `${BREW_METHOD_LABELS[method]}, selected`
                  : BREW_METHOD_LABELS[method]
              }
              accessibilityRole="button"
              className={`px-3 py-1.5 rounded-full border ${
                methodFilter === method
                  ? 'bg-harvest-500 border-harvest-500'
                  : 'border-latte-200 dark:border-ristretto-700'
              }`}
            >
              <Text
                className={`text-xs font-medium ${methodFilter === method ? 'text-white' : 'text-latte-700 dark:text-latte-400'}`}
              >
                {BREW_METHOD_LABELS[method]}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Recipe list */}
      {loading ? (
        <View className="flex-1 px-4 pt-2">
          {/* Mirrors the "N recipes" header line that ListHeaderComponent
              renders so cards don't shift down when content lands. */}
          <View className="mb-3 mt-2 h-3 justify-center">
            <Skeleton
              className="bg-oat-200 dark:bg-ristretto-700 rounded"
              style={{ height: 9, width: 60 }}
            />
          </View>
          {numColumns > 1 ? (
            <View className="flex-row flex-wrap">
              {Array.from({ length: 6 }).map((_, i) => (
                <View key={i} style={{ width: '50%', paddingHorizontal: 4 }}>
                  <RecipeCardSkeleton />
                </View>
              ))}
            </View>
          ) : (
            Array.from({ length: 6 }).map((_, i) => <RecipeCardSkeleton key={i} />)
          )}
        </View>
      ) : error ? (
        <View className="flex-1 items-center justify-center px-8">
          <Text className="text-latte-600 dark:text-latte-500 text-sm text-center">{error}</Text>
        </View>
      ) : (
        <LegendList
          extraData={listExtraData}
          data={recipes}
          keyExtractor={(r) => r.id}
          numColumns={numColumns}
          key={numColumns}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 96 }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#ff9d37" />
          }
          onEndReached={fetchMore}
          onEndReachedThreshold={0.3}
          ListHeaderComponent={
            recipes.length > 0 ? (
              <Text className="text-latte-500 dark:text-latte-600 text-xs mb-3 mt-2">
                {recipes.length} recipe{recipes.length !== 1 ? 's' : ''}
              </Text>
            ) : null
          }
          ListFooterComponent={
            loadingMore ? (
              <View className="py-4 items-center">
                <ActivityIndicator color="#ff9d37" />
              </View>
            ) : null
          }
          ListEmptyComponent={
            <View className="items-center py-16">
              <Text className="text-latte-600 dark:text-latte-500 text-sm text-center">
                {myGearOnly && myGrinderId.length === 0
                  ? 'Add grinders in your profile to filter by gear.'
                  : 'No brews found. Be the first to submit one.'}
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              testID="recipe-item"
              activeOpacity={0.85}
              onPress={() => router.push(`/recipe/${item.id}`)}
              style={numColumns > 1 ? { flex: 1, marginHorizontal: 4 } : undefined}
            >
              <RecipeCard
                recipe={item}
                upvoted={upvotedIds.has(item.id)}
                onUpvote={() => toggleUpvote(item.id)}
                isAuthorBacker={item.user_id ? backerIds.has(item.user_id) : false}
              />
            </TouchableOpacity>
          )}
        />
      )}
    </View>
  );
}

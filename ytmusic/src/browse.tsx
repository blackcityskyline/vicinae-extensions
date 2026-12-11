import {
  Action,
  ActionPanel,
  Icon,
  List,
  Toast,
  environment,
  getPreferenceValues,
  open,
  openExtensionPreferences,
  showToast,
} from "@vicinae/api";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { useCallback, useEffect, useRef, useState } from "react";

import { loadAuth, type AuthResult } from "~/api/auth";
import { readHistory, recordPlay } from "~/api/history";
import { playTracks, queueTrack } from "~/api/backend";
import { shuffled } from "~/api/mpv";
import {
  buildMusicConfig,
  downloadAudio,
  downloadPlaylistAudio,
  play,
  type MusicConfig,
} from "~/api/player";
import {
  previewAlbums,
  previewArtists,
  previewCharts,
  keptRows,
  previewFor,
  previewGenres,
  previewHistory,
  previewHome,
  previewLiked,
  previewNowPlaying,
  previewPlaylists,
  previewSubscriptions,
  type PreviewRow,
} from "~/api/preview";
import { rememberTracks } from "~/api/queue";
import {
  LIBRARY_ALBUMS,
  LIBRARY_ARTISTS,
  LIBRARY_PLAYLISTS,
  LIBRARY_SUBSCRIPTIONS,
  LIKED_SONGS,
  MUSIC_CHARTS,
  MUSIC_GENRES,
  MUSIC_HOME,
  addTrackToPlaylist,
  isSignedIn,
  likePlaylist,
  likeTrack,
  musicAlbum,
  musicArtist,
  musicBrowse,
  musicDiscography,
  musicHistory,
  musicLibraryItems,
  musicLibraryPlaylists,
  musicPlaylistContinuation,
  musicPlaylistPage,
  searchMusic,
  setAuth,
  type SearchFilter,
} from "~/api/ytmusic";
import { configureInk, previewMarkdown, useTrackPane, type PreviewLine, type Row } from "~/lib/pane";
import { NowPlayingView } from "~/now-playing";
import {
  musicBrowseUrl,
  musicPlaylistUrl,
  iconUrl,
  paneCoverUrl,
  musicTrackUrl,
  totalDuration,
  durationText,
  type MusicAlbum,
  type MusicArtist,
  type MusicItem,
  type MusicPageRef,
  type MusicPlaylist,
  type MusicPlaylistDetail,
  type MusicShelf,
  type MusicThumbnail,
  type MusicTrack,
} from "~/utils/ytmusic";

configureInk(environment.appearance);

const PAGES = [
  {
    title: "Music Home",
    subtitle: "YouTube Music's shelves: quick picks, new releases and more",
    browseId: MUSIC_HOME,
    icon: Icon.Music,
  },
  {
    title: "Moods & Genres",
    subtitle: "Browse YouTube Music by mood and by genre",
    browseId: MUSIC_GENRES,
    icon: Icon.Waveform,
  },
  {
    title: "Charts",
    subtitle: "YouTube Music's charts, global and by country",
    browseId: MUSIC_CHARTS,
    icon: Icon.LineChart,
  },
];

const SEARCH_FILTERS: Array<{ title: string; value: SearchFilter }> = [
  { title: "All", value: "all" },
  { title: "Songs", value: "songs" },
  { title: "Videos", value: "videos" },
  { title: "Albums", value: "albums" },
  { title: "Artists", value: "artists" },
  { title: "Playlists", value: "playlists" },
];

const PAGE_NAMES: Record<MusicPageRef["pageType"], string> = {
  artist: "Artist",
  podcast: "Podcast",
  profile: "Profile",
  genre: "Mood or genre",
  page: "Page",
};

const PAGE_ICONS: Record<MusicPageRef["pageType"], Icon> = {
  artist: Icon.PersonCircle,
  podcast: Icon.Microphone,
  profile: Icon.Person,
  genre: Icon.Waveform,
  page: Icon.Music,
};

type Field = { title: string; text: string };

type Props = { config: MusicConfig };

type Preferences = {
  player?: string;
  playerArgs?: string;
  playerWindow?: boolean;
  downloadDir?: string;
  cookies?: string;
  cookiesFile?: string;
  authUser?: string;
};

async function attempt(failureTitle: string, task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (error) {
    await showToast(
      Toast.Style.Failure,
      failureTitle,
      error instanceof Error ? error.message : String(error),
    );
  }
}

/** A queue the player did not start: remember its titles, but never fail the play over a cache. */
function remember(config: MusicConfig, tracks: MusicTrack[]): void {
  try {
    rememberTracks(config, tracks);
  } catch {
    // the queue is a convenience; a read-only cache folder must not block playback
  }
}

function startPlay(url: string, config: MusicConfig): void {
  void attempt("Could not start the player", () => play(url, config));
}

function startQueue(track: MusicTrack, config: MusicConfig, next: boolean): void {
  if (!track.videoId) return;
  remember(config, [track]);
  void attempt("Could not add to the queue", () => queueTrack(track, config, next));
}

/** Play All: a public song queue in mpv, or the playlist URL for any other player. */
function startPlayTracks(
  tracks: MusicTrack[],
  config: MusicConfig,
  fallbackUrl: string,
  shuffle = false,
): void {
  const playable = tracks.filter((track) => track.videoId);
  remember(config, tracks);
  if (config.player !== "mpv" || playable.length === 0) {
    startPlay(fallbackUrl, config);
    return;
  }

  void attempt("Could not start the player", () => playTracks(shuffle ? shuffled(playable) : playable, config));
}

/** A playlist row has no tracks loaded yet; loading them keeps a private playlist playable. */
function startPlaylistTracks(playlistId: string, config: MusicConfig, shuffle = false): void {
  void attempt("Could not start the player", async () => {
    const tracks = (await musicPlaylistPage(playlistId)).tracks;
    remember(config, tracks);
    const playable = tracks.filter((track) => track.videoId);
    if (config.player !== "mpv" || playable.length === 0) {
      await play(musicPlaylistUrl(playlistId), config);
      return;
    }
    await playTracks(shuffle ? shuffled(playable) : playable, config);
  });
}

/** Playing records the song first: a failed player must not lose the history entry. */
function startTrack(track: MusicTrack, config: MusicConfig): void {
  const videoId = track.videoId;
  if (!videoId) return;

  try {
    recordPlay(config, track);
  } catch {
    // the history is a convenience; a read-only cache folder must not block playback
  }
  remember(config, [track]);
  if (config.player === "mpv") {
    void attempt("Could not start the player", () => playTracks([track], config));
    return;
  }
  startPlay(musicTrackUrl(videoId), config);
}

function startDownload(url: string, config: MusicConfig): void {
  void attempt("Could not start the download", () => downloadAudio(url, config));
}

function startPlaylistDownload(url: string, title: string, config: MusicConfig): void {
  void attempt("Could not start the download", () => downloadPlaylistAudio(url, title, config));
}

function startLike(videoId: string, title: string): void {
  void attempt(`Could not like ${title}`, () =>
    likeTrack(videoId, true).then(async () => {
      await showToast(Toast.Style.Success, "Liked", title);
    }),
  );
}

function startSave(playlistId: string, title: string): void {
  void attempt(`Could not save ${title}`, () =>
    likePlaylist(playlistId, true).then(async () => {
      await showToast(Toast.Style.Success, "Saved", title);
    }),
  );
}

/** Titles can carry markdown punctuation; the pane is markdown. */
function thumbnailOf(thumbnails: MusicThumbnail[]): string | undefined {
  return thumbnails[thumbnails.length - 1]?.url;
}

function iconFor(thumbnails: MusicThumbnail[], fallback: Icon) {
  const url = thumbnailOf(thumbnails);
  return url ? { source: iconUrl(url) } : fallback;
}

/**
 * The side pane, the same two cards Now Playing shows: the cover, then the title,
 * the artist and the facts. A `metadata` bar was the other half of the old pane
 * and left a gap under the title, so the facts are rows in the info card
 * (`lib/pane`). Free text — an album's or an artist's description — has no room
 * in a card and goes under the two.
 */
function Detail({
  open = true,
  title,
  subtitle,
  thumbnails,
  description,
  fields = [],
}: {
  open?: boolean;
  title: string;
  subtitle?: string;
  thumbnails: MusicThumbnail[];
  description?: string;
  fields?: Field[];
}) {
  const markdown = useTrackPane(
    {
      cover: paneCoverUrl(thumbnailOf(thumbnails)),
      title,
      subtitle,
      description,
      rows: fields.map((field): Row => [field.title, field.text]),
    },
    open,
  );

  return <List.Item.Detail markdown={open ? markdown : ""} />;
}

/** Loads a page once; `load` must be stable for the lifetime of the view. */
function useLoaded<T>(load: () => Promise<T>) {
  const [value, setValue] = useState<T | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setValue(undefined);
    setProblem(null);
    setIsLoading(true);

    load()
      .then((found) => {
        if (!cancelled) setValue(found);
      })
      .catch((error: unknown) => {
        if (!cancelled) setProblem(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [load]);

  return { value, problem, isLoading };
}

function EmptyView({ problem, what }: { problem: string | null; what: string }) {
  return (
    <List.EmptyView
      icon={problem ? Icon.Warning : Icon.Music}
      title={problem ? `Could not load the ${what}` : `Nothing in this ${what}`}
      description={problem ?? "Try another page, or search YouTube Music."}
    />
  );
}

function previewForPage(browseId: string): () => Promise<PreviewRow[]> {
  if (browseId === MUSIC_HOME) return previewHome;
  if (browseId === MUSIC_GENRES) return previewGenres;
  return previewCharts;
}

/**
 * The right pane of a page that is not open yet: its name and words, and what it
 * holds as a card of lines (`lib/pane`). Lines load only for the selected item,
 * and a cached page is fetched once per command process.
 */
function PreviewDetail({
  open = true,
  title,
  description,
  load,
  cacheKey,
}: {
  open?: boolean;
  title: string;
  description: string;
  load: () => Promise<PreviewRow[]>;
  cacheKey?: string;
}) {
  const loader = useRef(load);
  loader.current = load;

  const [rows, setRows] = useState<PreviewRow[] | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!open) {
      setRows(undefined);
      setProblem(null);
      return;
    }
    // the lines the last command drew for this page, so the pane is not a spinner
    setRows(cacheKey === undefined ? undefined : keptRows(cacheKey));
    setProblem(null);

    const promise = cacheKey ? previewFor(cacheKey, loader.current) : loader.current();
    promise.then(
      (found) => {
        if (!cancelled) setRows(found);
      },
      (error: unknown) => {
        if (!cancelled) setProblem(error instanceof Error ? error.message : String(error));
      },
    );

    return () => {
      cancelled = true;
    };
  }, [cacheKey, open]);

  const note =
    problem !== null
      ? problem
      : rows === undefined
        ? "Loading…"
        : rows.length === 0
          ? "Nothing to show"
          : undefined;
  const lines = (rows ?? []).map((row): PreviewLine => [row.title, row.subtitle ?? ""]);

  const md = previewMarkdown(title, description, lines, note);
  return <List.Item.Detail markdown={open ? md : ""} />;
}

function artistsOf(artists: { name: string }[]): string {
  return artists.map((artist) => artist.name).join(", ");
}

function trackFields(track: MusicTrack): Field[] {
  const fields: Field[] = [{ title: "Type", text: track.kind === "song" ? "Song" : "Music video" }];
  if (track.album) fields.push({ title: "Album", text: track.album.name });
  if (track.explicit) fields.push({ title: "Explicit", text: "Yes" });
  return fields;
}

function albumFields(album: MusicAlbum): Field[] {
  const fields: Field[] = [{ title: "Type", text: album.kind }];
  const artists = artistsOf(album.artists);
  if (artists !== "") fields.push({ title: "Artist", text: artists });
  if (album.year !== undefined) fields.push({ title: "Year", text: String(album.year) });
  if (album.trackCount !== undefined) fields.push({ title: "Tracks", text: String(album.trackCount) });
  return fields;
}

/**
 * How long an album runs, summed from the tracks the page loaded. A row or a
 * search result carries a count, not lengths, so it has none to show; a playlist
 * states its own in the header instead.
 */
function durationFields(tracks: MusicTrack[] | undefined): Field[] {
  const total = totalDuration(tracks ?? []);
  return total ? [{ title: "Duration", text: total }] : [];
}

function playlistFields(playlist: MusicPlaylist): Field[] {
  const fields: Field[] = [];
  if (playlist.author) fields.push({ title: "Author", text: playlist.author });
  if (playlist.trackCount !== undefined) fields.push({ title: "Tracks", text: String(playlist.trackCount) });
  const duration = durationText(playlist.duration);
  if (duration) fields.push({ title: "Duration", text: duration });
  return fields;
}

function artistFields(artist: MusicArtist): Field[] {
  return artist.subscribers ? [{ title: "Subscribers", text: artist.subscribers }] : [];
}

function TrackRow({ track, open, config }: { track: MusicTrack; open: boolean; config: MusicConfig }) {
  const videoId = track.videoId;
  if (!videoId) return null;
  const url = musicTrackUrl(videoId);
  const artists = artistsOf(track.artists);
  const signedIn = isSignedIn();
  const queued = config.player === "mpv";

  return (
    <List.Item
      id={trackKey(track)}
      title={track.title}
      subtitle={artists || undefined}
      icon={iconFor(track.thumbnails, Icon.Music)}
      keywords={track.artists.map((artist) => artist.name)}
      detail={
        <Detail
          open={open}
          title={track.title}
          subtitle={artists}
          thumbnails={track.thumbnails}
          fields={trackFields(track)}
        />
      }
      actions={
        <ActionPanel>
          <Action title="Play" icon={Icon.Play} shortcut="open" onAction={() => startTrack(track, config)} />
          {queued ? (
            <Action
              title="Play Next"
              icon={Icon.Forward}
              shortcut={{ modifiers: ["ctrl"], key: "n" }}
              onAction={() => startQueue(track, config, true)}
            />
          ) : null}
          {queued ? (
            <Action
              title="Add to Queue"
              icon={Icon.Plus}
              shortcut={{ modifiers: ["ctrl"], key: "q" }}
              onAction={() => startQueue(track, config, false)}
            />
          ) : null}
          {signedIn ? (
            <Action
              title="Like"
              icon={Icon.Heart}
              shortcut={{ modifiers: ["ctrl"], key: "l" }}
              onAction={() => startLike(videoId, track.title)}
            />
          ) : null}
          {signedIn ? (
            <Action.Push
              title="Add to Playlist"
              icon={Icon.PlusCircle}
              shortcut={{ modifiers: ["ctrl", "shift"], key: "p" }}
              target={<AddToPlaylistView track={track} config={config} />}
            />
          ) : null}
          <Action
            title="Download Audio"
            icon={Icon.Download}
            shortcut={{ modifiers: ["ctrl", "shift"], key: "a" }}
            onAction={() => startDownload(url, config)}
          />
          <Action.OpenInBrowser
            title="Open in YouTube Music"
            url={url}
            shortcut={{ modifiers: ["ctrl", "shift"], key: "o" }}
          />
          <Action.CopyToClipboard title="Copy URL" content={url} shortcut="copy" />
        </ActionPanel>
      }
    />
  );
}

function AlbumRow({ album, open, ...props }: Props & { album: MusicAlbum; open: boolean }) {
  const url = musicBrowseUrl(album.browseId);
  const playlistId = album.playlistId;
  return (
    <List.Item
      id={albumKey(album)}
      title={album.title}
      subtitle={artistsOf(album.artists) || undefined}
      icon={iconFor(album.thumbnails, Icon.Music)}
      keywords={album.artists.map((artist) => artist.name)}
      detail={
        <Detail
          open={open}
          title={album.title}
          subtitle={artistsOf(album.artists)}
          thumbnails={album.thumbnails}
          fields={albumFields(album)}
        />
      }
      actions={
        <ActionPanel>
          <Action.Push
            title="Open Album"
            icon={Icon.Music}
            shortcut="open"
            target={<AlbumView browseId={album.browseId} title={album.title} {...props} />}
          />
          {playlistId && isSignedIn() ? (
            <Action
              title="Save Album"
              icon={Icon.Heart}
              shortcut={{ modifiers: ["ctrl"], key: "l" }}
              onAction={() => startSave(playlistId, album.title)}
            />
          ) : null}
          <Action.OpenInBrowser
            title="Open in YouTube Music"
            url={url}
            shortcut={{ modifiers: ["ctrl", "shift"], key: "o" }}
          />
          <Action.CopyToClipboard title="Copy URL" content={url} shortcut="copy" />
        </ActionPanel>
      }
    />
  );
}

/**
 * A playlist row knows its name and little else: the length, the owner and the
 * description live on the page, and the page answer carries all of them, so the
 * card is drawn complete instead of growing a row a second later. Every row's
 * pane is mounted, so only the selected row asks, and only once the arrow keys
 * settle.
 */
function usePlaylistPage(
  playlistId: string,
  selected: boolean,
): { page?: MusicPlaylistDetail; failed: boolean } {
  const [page, setPage] = useState<MusicPlaylistDetail | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!selected) return;
    let active = true;

    const timer = setTimeout(() => {
      musicPlaylistPage(playlistId).then(
        (found) => {
          if (active) setPage(found);
        },
        // a page that cannot be had must not leave the pane empty forever
        () => {
          if (active) setFailed(true);
        },
      );
    }, 120);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [playlistId, selected]);

  return { page, failed };
}

function PlaylistRow({
  playlist,
  open,
  ...props
}: Props & { playlist: MusicPlaylist; open: boolean }) {
  const url = musicPlaylistUrl(playlist.id);
  // a row whose length is already known draws its card complete; only a row without one asks
  const { page, failed } = usePlaylistPage(playlist.id, open && playlist.duration === undefined);
  const shown = page?.playlist ?? playlist;
  // a page that names no owner or count must not take the ones the list already had
  const author = shown.author ?? playlist.author;
  const trackCount = shown.trackCount ?? playlist.trackCount;
  // the card is drawn once and complete: a pane that grows a `Duration` a second later is the
  // thing this row exists to avoid
  const card =
    !open || (shown.duration === undefined && !failed) ? undefined : (
      <Detail
        title={shown.title}
        thumbnails={shown.thumbnails}
        fields={playlistFields({ ...shown, author, trackCount })}
      />
    );

  return (
    <List.Item
      id={`playlist:${playlist.id}`}
      title={shown.title}
      icon={iconFor(shown.thumbnails, Icon.BulletPoints)}
      keywords={author ? [author] : []}
      detail={card}
      actions={
        <ActionPanel>
          <Action.Push
            title="Open Playlist"
            icon={Icon.BulletPoints}
            shortcut="open"
            target={<PlaylistView playlistId={playlist.id} title={playlist.title} {...props} />}
          />
          <Action
            title="Play All"
            icon={Icon.Play}
            shortcut={{ modifiers: ["ctrl", "shift"], key: "p" }}
            onAction={() => startPlaylistTracks(playlist.id, props.config)}
          />
          <Action
            title="Shuffle Play"
            icon={Icon.Shuffle}
            shortcut={{ modifiers: ["ctrl", "shift"], key: "s" }}
            onAction={() => startPlaylistTracks(playlist.id, props.config, true)}
          />
          {isSignedIn() ? (
            <Action
              title="Save Playlist"
              icon={Icon.Heart}
              shortcut={{ modifiers: ["ctrl"], key: "l" }}
              onAction={() => startSave(playlist.id, playlist.title)}
            />
          ) : null}
          <Action
            title="Download All"
            icon={Icon.Download}
            shortcut={{ modifiers: ["ctrl", "shift"], key: "d" }}
            onAction={() => startPlaylistDownload(url, playlist.title, props.config)}
          />
          <Action.OpenInBrowser
            title="Open in YouTube Music"
            url={url}
            shortcut={{ modifiers: ["ctrl", "shift"], key: "o" }}
          />
          <Action.CopyToClipboard title="Copy URL" content={url} shortcut="copy" />
        </ActionPanel>
      }
    />
  );
}

function PageRow({ page, open, ...props }: Props & { page: MusicPageRef; open: boolean }) {
  const url = musicBrowseUrl(page.browseId);
  const target =
    page.pageType === "artist" ? (
      <ArtistView browseId={page.browseId} title={page.title} {...props} />
    ) : (
      <ShelvesView title={page.title} browseId={page.browseId} params={page.params} {...props} />
    );

  return (
    <List.Item
      id={pageKey(page)}
      title={page.title}
      icon={iconFor(page.thumbnails, PAGE_ICONS[page.pageType])}
      detail={
        <Detail
          open={open}
          title={page.title}
          thumbnails={page.thumbnails}
          fields={[{ title: "Type", text: PAGE_NAMES[page.pageType] }]}
        />
      }
      actions={
        <ActionPanel>
          <Action.Push
            title={`Open ${PAGE_NAMES[page.pageType]}`}
            icon={PAGE_ICONS[page.pageType]}
            shortcut="open"
            target={target}
          />
          <Action.OpenInBrowser
            title="Open in YouTube Music"
            url={url}
            shortcut={{ modifiers: ["ctrl", "shift"], key: "o" }}
          />
          <Action.CopyToClipboard title="Copy URL" content={url} shortcut="copy" />
        </ActionPanel>
      }
    />
  );
}

function ItemRow({ item, selected, ...props }: Props & { item: MusicItem; selected?: string }) {
  const open = selected === itemKey(item);
  if ("track" in item) return <TrackRow track={item.track} open={open} config={props.config} />;
  if ("album" in item) return <AlbumRow album={item.album} open={open} {...props} />;
  if ("playlist" in item) return <PlaylistRow playlist={item.playlist} open={open} {...props} />;
  return <PageRow page={item.page} open={open} {...props} />;
}

/** A row's id, which is also the id `onSelectionChange` reports for it. */
function trackKey(track: MusicTrack): string {
  return `track:${track.videoId ?? track.title}`;
}

function albumKey(album: MusicAlbum): string {
  return `album:${album.browseId}`;
}

function pageKey(page: MusicPageRef): string {
  return `page:${page.browseId}:${page.title}`;
}

function itemKey(item: MusicItem): string {
  if ("track" in item) return trackKey(item.track);
  if ("album" in item) return albumKey(item.album);
  if ("playlist" in item) return `playlist:${item.playlist.id}`;
  return pageKey(item.page);
}

/**
 * The row whose pane is on screen. A list opens with its first row showing and
 * does not always report that, so `first` counts as selected until the cursor
 * moves.
 */
function useRowSelection(first?: string): [string | undefined, (id: string | undefined) => void] {
  const [picked, setPicked] = useState<string | undefined>(undefined);
  return [picked ?? first, setPicked];
}

function useSelectedRow(items: MusicItem[]): [string | undefined, (id: string) => void] {
  const first = items[0];
  return useRowSelection(first ? itemKey(first) : undefined);
}

function ShelfSections({
  shelves,
  selected,
  ...props
}: Props & { shelves: MusicShelf[]; selected?: string }) {
  return (
    <>
      {shelves.map((shelf, index) => (
        <List.Section key={`${shelf.title ?? "shelf"}:${index}`} title={shelf.title}>
          {shelf.items.map((item, itemIndex) => (
            <ItemRow
              key={`${itemKey(item)}:${itemIndex}`}
              item={item}
              selected={selected}
              {...props}
            />
          ))}
        </List.Section>
      ))}
    </>
  );
}

/** A YouTube Music page ytmusic-rs has no model for: home, charts, moods, genres. */
function ShelvesView({
  title,
  browseId,
  params,
  ...props
}: Props & { title: string; browseId: string; params?: string }) {
  const load = useCallback(() => musicBrowse(browseId, params), [browseId, params]);
  const { value, problem, isLoading } = useLoaded(load);
  const shelves = value ?? [];
  const [selected, select] = useSelectedRow(shelves.flatMap((shelf) => shelf.items));

  return (
    <List
      navigationTitle={title}
      isLoading={isLoading}
      isShowingDetail
      searchBarPlaceholder={`Filter ${title.toLowerCase()}`}
      onSelectionChange={select}
    >
      <ShelfSections shelves={shelves} selected={selected} {...props} />
      {shelves.length === 0 && !isLoading ? <EmptyView problem={problem} what="page" /> : null}
    </List>
  );
}

function AlbumView({ browseId, title, ...props }: Props & { browseId: string; title: string }) {
  const load = useCallback(() => musicAlbum(browseId), [browseId]);
  const { value, problem, isLoading } = useLoaded(load);
  const album = value?.album;
  const playlistId = album?.playlistId;
  const playlistUrl = playlistId ? musicPlaylistUrl(playlistId) : undefined;
  // the album's own row is the first one, and the list opens with it showing
  const [selected, select] = useRowSelection("album");

  return (
    <List
      navigationTitle={album?.title ?? title}
      isLoading={isLoading}
      isShowingDetail
      searchBarPlaceholder="Filter the album"
      onSelectionChange={select}
    >
      {album ? (
        <List.Section title={album.kind}>
          <List.Item
            id="album"
            title={album.title}
            subtitle={artistsOf(album.artists)}
            icon={iconFor(album.thumbnails, Icon.Music)}
            detail={
              <Detail
                open={selected === "album"}
                title={album.title}
                subtitle={artistsOf(album.artists)}
                thumbnails={album.thumbnails}
                description={value?.description}
                fields={[...albumFields(album), ...durationFields(value?.tracks)]}
              />
            }
            actions={
              <ActionPanel>
                {playlistUrl ? (
                  <Action
                    title="Play All"
                    icon={Icon.Play}
                    shortcut="open"
                    onAction={() => startPlayTracks(value?.tracks ?? [], props.config, playlistUrl)}
                  />
                ) : null}
                {playlistUrl ? (
                  <Action
                    title="Shuffle Play"
                    icon={Icon.Shuffle}
                    shortcut={{ modifiers: ["ctrl", "shift"], key: "s" }}
                    onAction={() =>
                      startPlayTracks(value?.tracks ?? [], props.config, playlistUrl, true)
                    }
                  />
                ) : null}
                {playlistId && isSignedIn() ? (
                  <Action
                    title="Save Album"
                    icon={Icon.Heart}
                    shortcut={{ modifiers: ["ctrl"], key: "l" }}
                    onAction={() => startSave(playlistId, album.title)}
                  />
                ) : null}
                {playlistUrl ? (
                  <Action
                    title="Download All"
                    icon={Icon.Download}
                    shortcut={{ modifiers: ["ctrl", "shift"], key: "d" }}
                    onAction={() => startPlaylistDownload(playlistUrl, album.title, props.config)}
                  />
                ) : null}
                <Action.OpenInBrowser
                  title="Open in YouTube Music"
                  url={musicBrowseUrl(browseId)}
                  shortcut={{ modifiers: ["ctrl", "shift"], key: "o" }}
                />
                <Action.CopyToClipboard
                  title="Copy URL"
                  content={musicBrowseUrl(browseId)}
                  shortcut="copy"
                />
              </ActionPanel>
            }
          />
        </List.Section>
      ) : null}
      {(value?.tracks.length ?? 0) > 0 ? (
        <List.Section title="Tracks">
          {(value?.tracks ?? []).map((track, index) => (
            <TrackRow
              key={`${track.videoId ?? track.title}:${index}`}
              track={track}
              open={selected === trackKey(track)}
              config={props.config}
            />
          ))}
        </List.Section>
      ) : null}
      {!album && !isLoading ? <EmptyView problem={problem} what="album" /> : null}
    </List>
  );
}

function PlaylistView({
  playlistId,
  title,
  ...props
}: Props & { playlistId: string; title: string }) {
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof musicPlaylistPage>> | undefined>(undefined);
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [token, setToken] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const url = musicPlaylistUrl(playlistId);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);

    musicPlaylistPage(playlistId)
      .then((found) => {
        if (cancelled) return;
        setDetail(found);
        setTracks(found.tracks);
        setToken(found.continuation);
        setProblem(null);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setProblem(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [playlistId]);

  const loadMore = async (): Promise<void> => {
    if (!token || isLoadingMore) return;
    setIsLoadingMore(true);

    try {
      const page = await musicPlaylistContinuation(token);
      setTracks((previous) => [...previous, ...page.tracks]);
      setToken(page.continuation);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      setToken(undefined);
    } finally {
      setIsLoadingMore(false);
    }
  };

  const playlist = detail?.playlist;
  // the playlist's own row is the first one, and the list opens with it showing
  const [selected, select] = useRowSelection("playlist");

  return (
    <List
      navigationTitle={playlist?.title ?? title}
      isLoading={isLoading || isLoadingMore}
      isShowingDetail
      searchBarPlaceholder="Filter the playlist"
      pagination={token ? { hasMore: true, onLoadMore: loadMore } : undefined}
      onSelectionChange={select}
    >
      {playlist ? (
        <List.Section title="Playlist">
          <List.Item
            id="playlist"
            title={playlist.title}
            icon={iconFor(playlist.thumbnails, Icon.BulletPoints)}
            detail={
              <Detail
                open={selected === "playlist"}
                title={playlist.title}
                thumbnails={playlist.thumbnails}
                description={detail?.description}
                fields={playlistFields(playlist)}
              />
            }
            actions={
              <ActionPanel>
                <Action
                  title="Play All"
                  icon={Icon.Play}
                  shortcut="open"
                  onAction={() => startPlayTracks(tracks, props.config, url)}
                />
                <Action
                  title="Shuffle Play"
                  icon={Icon.Shuffle}
                  shortcut={{ modifiers: ["ctrl", "shift"], key: "s" }}
                  onAction={() => startPlayTracks(tracks, props.config, url, true)}
                />
                {isSignedIn() && playlist.id !== LIKED_SONGS ? (
                  <Action
                    title="Save Playlist"
                    icon={Icon.Heart}
                    shortcut={{ modifiers: ["ctrl"], key: "l" }}
                    onAction={() => startSave(playlist.id, playlist.title)}
                  />
                ) : null}
                <Action
                  title="Download All"
                  icon={Icon.Download}
                  shortcut={{ modifiers: ["ctrl", "shift"], key: "d" }}
                  onAction={() => startPlaylistDownload(url, playlist.title, props.config)}
                />
                <Action.OpenInBrowser
                  title="Open in YouTube Music"
                  url={url}
                  shortcut={{ modifiers: ["ctrl", "shift"], key: "o" }}
                />
                <Action.CopyToClipboard title="Copy URL" content={url} shortcut="copy" />
              </ActionPanel>
            }
          />
        </List.Section>
      ) : null}
      {tracks.length > 0 ? (
        <List.Section title="Tracks">
          {tracks.map((track, index) => (
            <TrackRow
              key={`${track.videoId ?? track.title}:${index}`}
              track={track}
              open={selected === trackKey(track)}
              config={props.config}
            />
          ))}
        </List.Section>
      ) : null}
      {tracks.length === 0 && !isLoading ? <EmptyView problem={problem} what="playlist" /> : null}
    </List>
  );
}

function ArtistView({ browseId, title, ...props }: Props & { browseId: string; title: string }) {
  const load = useCallback(() => musicArtist(browseId), [browseId]);
  const { value, problem, isLoading } = useLoaded(load);
  // the artist's own row is the first one, and the list opens with it showing
  const [selected, select] = useRowSelection("artist");

  return (
    <List
      navigationTitle={value?.name ?? title}
      isLoading={isLoading}
      isShowingDetail
      searchBarPlaceholder="Filter the artist's songs and releases"
      onSelectionChange={select}
    >
      {value ? (
        <List.Section title={value.name}>
          <List.Item
            id="artist"
            title={value.name}
            subtitle={value.subscribers}
            icon={iconFor(value.thumbnails, Icon.PersonCircle)}
            detail={
              <Detail
                open={selected === "artist"}
                title={value.name}
                subtitle={value.subscribers}
                thumbnails={value.thumbnails}
                description={value.description}
                fields={artistFields(value)}
              />
            }
            actions={
              <ActionPanel>
                <Action.OpenInBrowser
                  title="Open in YouTube Music"
                  url={musicBrowseUrl(browseId)}
                  shortcut="open"
                />
                <Action.CopyToClipboard title="Copy URL" content={musicBrowseUrl(browseId)} shortcut="copy" />
              </ActionPanel>
            }
          />
        </List.Section>
      ) : null}
      {value && value.topTracks.length > 0 ? (
        <List.Section title="Top songs">
          {value.topTracks.map((track, index) => (
            <TrackRow
              key={`${track.videoId ?? track.title}:${index}`}
              track={track}
              open={selected === trackKey(track)}
              config={props.config}
            />
          ))}
        </List.Section>
      ) : null}
      {value && value.albums.length > 0 ? (
        <List.Section title="Albums">
          {value.albums.map((album) => (
            <AlbumRow key={album.browseId} album={album} open={selected === albumKey(album)} {...props} />
          ))}
        </List.Section>
      ) : null}
      {value && value.singles.length > 0 ? (
        <List.Section title="Singles & EPs">
          {value.singles.map((album) => (
            <AlbumRow key={album.browseId} album={album} open={selected === albumKey(album)} {...props} />
          ))}
        </List.Section>
      ) : null}
      {value ? (
        <List.Section title="Everything">
          <List.Item
            title="All releases"
            subtitle="The artist's full discography"
            icon={Icon.BulletPoints}
            actions={
              <ActionPanel>
                <Action.Push
                  title="Open All Releases"
                  icon={Icon.BulletPoints}
                  shortcut="open"
                  target={
                    <DiscographyView
                      channelId={browseId}
                      title={`All releases · ${value.name}`}
                      {...props}
                    />
            }
                />
              </ActionPanel>
            }
          />
        </List.Section>
      ) : null}
      {!value && !isLoading ? <EmptyView problem={problem} what="artist" /> : null}
    </List>
  );
}

function DiscographyView({
  channelId,
  title,
  ...props
}: Props & { channelId: string; title: string }) {
  const load = useCallback(() => musicDiscography(channelId), [channelId]);
  const { value, problem, isLoading } = useLoaded(load);
  const albums = value ?? [];
  const firstAlbum = albums[0];
  const [selected, select] = useRowSelection(firstAlbum ? albumKey(firstAlbum) : undefined);

  return (
    <List
      navigationTitle={title}
      isLoading={isLoading}
      isShowingDetail
      searchBarPlaceholder="Filter the releases"
      onSelectionChange={select}
    >
      {albums.length > 0 ? (
        <List.Section title="Releases">
          {albums.map((album) => (
            <AlbumRow key={album.browseId} album={album} open={selected === albumKey(album)} {...props} />
          ))}
        </List.Section>
      ) : null}
      {albums.length === 0 && !isLoading ? <EmptyView problem={problem} what="discography" /> : null}
    </List>
  );
}

/** A library page: saved albums, artists, playlists or the channels the user follows. */
function LibraryView({ browseId, title, ...props }: Props & { browseId: string; title: string }) {
  const [value, setValue] = useState<MusicItem[] | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // A library page arrives a page at a time: show the first one instead of a
  // spinner until the last continuation. The cached copy answers at once.
  useEffect(() => {
    let cancelled = false;
    setValue(undefined);
    setProblem(null);
    setIsLoading(true);

    musicLibraryItems(browseId, (page) => {
      if (cancelled) return;
      setValue(page);
      setIsLoading(false);
    })
      .then((found) => {
        if (!cancelled) setValue(found);
      })
      .catch((error: unknown) => {
        if (!cancelled) setProblem(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [browseId]);

  // the playlists grid starts with a create card and lists `LM` again; the Liked songs row has it
  const items = (value ?? []).filter((item) => {
    if (browseId !== LIBRARY_PLAYLISTS) return true;
    return "playlist" in item && item.playlist.id !== LIKED_SONGS;
  });

  const [selected, select] = useSelectedRow(items);

  return (
    <List
      navigationTitle={title}
      isLoading={isLoading}
      isShowingDetail
      searchBarPlaceholder={`Filter ${title.toLowerCase()}`}
      onSelectionChange={select}
    >
      {items.length > 0 ? (
        <List.Section title={title}>
          {items.map((item, index) => (
            <ItemRow key={`${itemKey(item)}:${index}`} item={item} selected={selected} {...props} />
          ))}
        </List.Section>
      ) : null}
      {items.length === 0 && !isLoading ? <EmptyView problem={problem} what={title.toLowerCase()} /> : null}
    </List>
  );
}

function HistoryView(props: Props) {
  const load = useCallback(() => musicHistory(), []);
  const { value, problem, isLoading } = useLoaded(load);
  const shelves = value ?? [];
  const [selected, select] = useSelectedRow(shelves.flatMap((shelf) => shelf.items));

  return (
    <List
      navigationTitle="History"
      isLoading={isLoading}
      isShowingDetail
      searchBarPlaceholder="Filter the history"
      onSelectionChange={select}
    >
      <ShelfSections shelves={shelves} selected={selected} {...props} />
      {shelves.length === 0 && !isLoading ? <EmptyView problem={problem} what="history" /> : null}
    </List>
  );
}

/** Every saved playlist, so a song can be added to one. */
function AddToPlaylistView({ track, config }: { track: MusicTrack; config: MusicConfig }) {
  const load = useCallback(() => musicLibraryPlaylists(), []);
  const { value, problem, isLoading } = useLoaded(load);
  const playlists = value ?? [];
  const videoId = track.videoId;

  return (
    <List
      navigationTitle={`Add ${track.title} to a playlist`}
      isLoading={isLoading}
      searchBarPlaceholder="Filter your playlists"
    >
      {playlists.length > 0 && videoId ? (
        <List.Section title="Your playlists">
          {playlists.map((playlist) => (
            <List.Item
              key={playlist.id}
              title={playlist.title}
              subtitle={playlist.author}
              icon={iconFor(playlist.thumbnails, Icon.BulletPoints)}
              actions={
                <ActionPanel>
                  <Action
                    title="Add to This Playlist"
                    icon={Icon.Plus}
                    shortcut="open"
                    onAction={() =>
                      void attempt(`Could not add to ${playlist.title}`, () =>
                        addTrackToPlaylist(playlist.id, videoId).then(async () => {
                          await showToast(
                            Toast.Style.Success,
                            "Added",
                            `${track.title} → ${playlist.title}`,
                          );
                        }),
                      )
                    }
                  />
                  <Action.Push
                    title="Open Playlist"
                    icon={Icon.BulletPoints}
                    shortcut={{ modifiers: ["ctrl"], key: "o" }}
                    target={<PlaylistView playlistId={playlist.id} title={playlist.title} config={config} />}
                  />
                </ActionPanel>
              }
            />
          ))}
        </List.Section>
      ) : null}
      {playlists.length === 0 && !isLoading ? (
        <List.EmptyView
          icon={problem ? Icon.Warning : Icon.BulletPoints}
          title={problem ? "Could not load your playlists" : "No playlists yet"}
          description={problem ?? "Create a playlist in YouTube Music, then it appears here."}
        />
      ) : null}
    </List>
  );
}

function PlayedRow({
  played,
  open,
  config,
}: {
  played: ReturnType<typeof readHistory>[number];
  open: boolean;
  config: MusicConfig;
}) {
  const track: MusicTrack = {
    videoId: played.videoId,
    title: played.title,
    artists: played.artists.map((name) => ({ name })),
    thumbnails: played.thumbnail ? [{ url: played.thumbnail }] : [],
    explicit: false,
    kind: "song",
  };

  return <TrackRow track={track} open={open} config={config} />;
}

/** The cookie sign-in the manifest describes, run once per command process and again on demand. */
function useSession(): [AuthResult, () => void] {
  const [session, setSession] = useState<AuthResult>(() => {
    const result = loadAuth(getPreferenceValues<Preferences>());
    setAuth(result.auth);
    return result;
  });

  const refresh = useCallback(() => {
    const result = loadAuth(getPreferenceValues<Preferences>());
    setAuth(result.auth);
    setSession(result);
    void showToast(
      result.auth ? Toast.Style.Success : Toast.Style.Failure,
      result.auth ? "Signed in" : "No session found",
      result.auth
        ? undefined
        : result.problem ??
            "Sign in at music.youtube.com in Firefox, Brave, Chrome, Chromium, Edge or Vivaldi, then read again.",
    );
  }, []);

  return [session, refresh];
}

/** Opens the sign-in page once, so a machine with no stored session has one to read later. */
function useBrowserSignIn(signedIn: boolean, cacheDir: string): void {
  useEffect(() => {
    if (signedIn) return;

    const marker = join(cacheDir, "sign-in-opened");
    if (existsSync(marker)) return;

    try {
      mkdirSync(cacheDir, { recursive: true });
      writeFileSync(marker, "");
    } catch {
      return;
    }

    void open("https://music.youtube.com").catch(() => undefined);
  }, [signedIn, cacheDir]);
}

export default function MusicCommand() {
  const [config] = useState(() => buildMusicConfig(getPreferenceValues<Preferences>()));
  const [session, refreshSession] = useSession();
  useBrowserSignIn(session.auth !== null, config.cacheDir);
  const [history] = useState(() => readHistory(config));
  const [text, setText] = useState("");
  const lastQuery = useRef("");
  const [filter, setFilter] = useState<SearchFilter>("all");
  const [shelves, setShelves] = useState<MusicShelf[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const trimmed = text.trim();
  const firstShelf = shelves[0]?.items[0];
  const [picked, select] = useRowSelection();
  const signedIn = session.auth !== null;
  // the home screen opens on its first row, a search on its first result
  const opening =
    trimmed.length === 0
      ? signedIn
        ? "home:now-playing"
        : "home:sign-in"
      : firstShelf
        ? itemKey(firstShelf)
        : undefined;
  const selected = picked ?? opening;

  useEffect(() => {
    // the rows a pick could name are gone: the pane follows the new first result
    select(undefined);
    if (trimmed.length < 2) {
      lastQuery.current = trimmed;
      setShelves([]);
      setProblem(null);
      setWaiting(false);
      return;
    }

    let cancelled = false;
    setWaiting(true);

    // Music's search endpoint is slower than a keystroke, so wait for a pause —
    // but the first two characters are not a keystroke in a row: searching them
    // at once is 350 ms less waiting for the first useful answer.
    const first = lastQuery.current.length < 2;
    lastQuery.current = trimmed;
    const timer = setTimeout(() => {
      searchMusic(trimmed, filter)
        .then((found) => {
          if (cancelled) return;
          setShelves(found);
          setProblem(null);
        })
        .catch((error: unknown) => {
          if (!cancelled) setProblem(error instanceof Error ? error.message : String(error));
        })
        .finally(() => {
          if (!cancelled) setWaiting(false);
        });
    }, first ? 0 : 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [trimmed, filter]);

  const filterDropdown = (
    <List.Dropdown
      tooltip="Limit the search to one kind of result"
      value={filter}
      onChange={(value) => setFilter(value as SearchFilter)}
    >
      {SEARCH_FILTERS.map((option) => (
        <List.Dropdown.Item key={option.value} title={option.title} value={option.value} />
      ))}
    </List.Dropdown>
  );

  return (
    <List
      navigationTitle="YouTube Music"
      isLoading={waiting}
      isShowingDetail
      searchBarPlaceholder="Search YouTube Music, or pick a page"
      searchBarAccessory={filterDropdown}
      onSearchTextChange={setText}
      onSelectionChange={select}
    >
      {trimmed.length === 0 ? (
        <>
          <List.Section title="Player">
            <List.Item
              id="home:now-playing"
              title="Now Playing"
              icon={Icon.Headphones}
              detail={
                <PreviewDetail
                  open={selected === "home:now-playing"}
                  title="Now Playing"
                  description="Controls the shared mpv; the list refreshes while it is open."
                  load={() => previewNowPlaying(config)}
                />
              }
              actions={
                <ActionPanel>
                  <Action.Push
                    title="Open Now Playing"
                    icon={Icon.Headphones}
                    shortcut="open"
                    target={<NowPlayingView config={config} />}
                  />
                </ActionPanel>
              }
            />
          </List.Section>
          {signedIn ? (
            <List.Section title="Library">
              <List.Item
                id="home:history"
                title="History"
                icon={Icon.Clock}
                detail={
                  <PreviewDetail
                    open={selected === "home:history"}
                    title="History"
                    description="The plays YouTube Music remembers, newest first."
                    load={previewHistory}
                    cacheKey="history"
                  />
                }
                actions={
                  <ActionPanel>
                    <Action.Push
                      title="Open History"
                      icon={Icon.Clock}
                      shortcut="open"
                      target={<HistoryView config={config} />}
                    />
                  </ActionPanel>
                }
              />
              <List.Item
                id="home:liked"
                title="Liked songs"
                icon={Icon.Heart}
                detail={
                  <PreviewDetail
                    open={selected === "home:liked"}
                    title="Liked songs"
                    description="Everything you gave a heart."
                    load={previewLiked}
                    cacheKey="liked"
                  />
                }
                actions={
                  <ActionPanel>
                    <Action.Push
                      title="Open Liked Songs"
                      icon={Icon.Heart}
                      shortcut="open"
                      target={<PlaylistView playlistId={LIKED_SONGS} title="Liked songs" config={config} />}
                    />
                  </ActionPanel>
                }
              />
              <List.Item
                id="home:albums"
                title="Albums"
                icon={Icon.Music}
                detail={
                  <PreviewDetail
                    open={selected === "home:albums"}
                    title="Albums"
                    description="The albums saved to your YouTube Music library."
                    load={previewAlbums}
                    cacheKey="library:albums"
                  />
                }
                actions={
                  <ActionPanel>
                    <Action.Push
                      title="Open Saved Albums"
                      icon={Icon.Music}
                      shortcut="open"
                      target={<LibraryView browseId={LIBRARY_ALBUMS} title="Albums" config={config} />}
                    />
                  </ActionPanel>
                }
              />
              <List.Item
                id="home:artists"
                title="Artists"
                icon={Icon.PersonCircle}
                detail={
                  <PreviewDetail
                    open={selected === "home:artists"}
                    title="Artists"
                    description="The artists behind the songs in your library."
                    load={previewArtists}
                    cacheKey="library:artists"
                  />
                }
                actions={
                  <ActionPanel>
                    <Action.Push
                      title="Open Library Artists"
                      icon={Icon.PersonCircle}
                      shortcut="open"
                      target={<LibraryView browseId={LIBRARY_ARTISTS} title="Artists" config={config} />}
                    />
                  </ActionPanel>
                }
              />
              <List.Item
                id="home:playlists"
                title="Playlists"
                icon={Icon.BulletPoints}
                detail={
                  <PreviewDetail
                    open={selected === "home:playlists"}
                    title="Playlists"
                    description="The playlists saved to your YouTube Music library."
                    load={previewPlaylists}
                    cacheKey="library:playlists"
                  />
                }
                actions={
                  <ActionPanel>
                    <Action.Push
                      title="Open Saved Playlists"
                      icon={Icon.BulletPoints}
                      shortcut="open"
                      target={<LibraryView browseId={LIBRARY_PLAYLISTS} title="Playlists" config={config} />}
                    />
                  </ActionPanel>
                }
              />
              <List.Item
                id="home:subscriptions"
                title="Subscriptions"
                icon={Icon.Person}
                detail={
                  <PreviewDetail
                    open={selected === "home:subscriptions"}
                    title="Subscriptions"
                    description="The channels you follow on YouTube Music."
                    load={previewSubscriptions}
                    cacheKey="library:subscriptions"
                  />
                }
                actions={
                  <ActionPanel>
                    <Action.Push
                      title="Open Subscriptions"
                      icon={Icon.Person}
                      shortcut="open"
                      target={
                        <LibraryView browseId={LIBRARY_SUBSCRIPTIONS} title="Subscriptions" config={config} />
                      }
                    />
                  </ActionPanel>
                }
              />
            </List.Section>
          ) : (
            <List.Section title="Account">
              <List.Item
                id="home:sign-in"
                title="Sign in to YouTube Music"
                subtitle={
                  session.problem ??
                  "Sign in in your browser, then read its cookies: your library, history and liked songs appear."
                }
                icon={Icon.Person}
                detail={
                  <List.Item.Detail
                    markdown={
                      selected === "home:sign-in"
                        ? [
                            "**Sign in with cookies**",
                            "YouTube Music's private API has no OAuth application; Google's OAuth tokens only open the public YouTube Data API, which has no library, history or playback.",
                            "The extension reads the session from Firefox, Brave, Chrome, Chromium, Edge or Vivaldi, or from Sonora's stored session. Otherwise paste the `Cookie` header into the `Cookies` preference.",
                            "1. Open `music.youtube.com` in the browser and sign in.",
                            "2. Pick **Read Browser Cookies** here.",
                          ].join("\n\n")
                        : ""
                    }
                  />
                }
                actions={
                  <ActionPanel>
                    <Action
                      title="Read Browser Cookies"
                      icon={Icon.ArrowClockwise}
                      shortcut="open"
                      onAction={refreshSession}
                    />
                    <Action
                      title="Open Browser Sign-In"
                      icon={Icon.Globe01}
                      shortcut={{ modifiers: ["ctrl"], key: "b" }}
                      onAction={() => void open("https://music.youtube.com").catch(() => undefined)}
                    />
                    <Action
                      title="Open Extension Preferences"
                      icon={Icon.Cog}
                      shortcut={{ modifiers: ["ctrl"], key: "," }}
                      onAction={() => void openExtensionPreferences()}
                    />
                  </ActionPanel>
                }
              />
            </List.Section>
          )}
          {history.length > 0 ? (
            <List.Section title="Recently played">
              {history.slice(0, 10).map((played) => (
                <PlayedRow
                  key={played.videoId}
                  played={played}
                  open={selected === `track:${played.videoId ?? played.title}`}
                  config={config}
                />
              ))}
            </List.Section>
          ) : null}
          <List.Section title="Browse">
            {PAGES.map((page) => (
              <List.Item
                key={page.title}
                id={`home:browse:${page.browseId}`}
                title={page.title}
                subtitle={page.subtitle}
                icon={page.icon}
                detail={
                  selected === `home:browse:${page.browseId}` ? (
                    <PreviewDetail
                      title={page.title}
                      description={page.subtitle}
                      load={previewForPage(page.browseId)}
                      cacheKey={`browse:${page.browseId}`}
                    />
                  ) : undefined
                }
                actions={
                  <ActionPanel>
                    <Action.Push
                      title={`Open ${page.title}`}
                      icon={page.icon}
                      shortcut="open"
                      target={<ShelvesView title={page.title} browseId={page.browseId} config={config} />}
                    />
                  </ActionPanel>
                }
              />
            ))}
          </List.Section>
        </>
      ) : trimmed.length < 2 ? (
        <List.EmptyView
          icon={Icon.Headphones}
          title="Keep typing"
          description="Two characters are enough to search YouTube Music."
        />
      ) : shelves.length > 0 ? (
        <ShelfSections shelves={shelves} selected={selected} config={config} />
      ) : waiting ? null : (
        <EmptyView problem={problem} what="search" />
      )}
    </List>
  );
}

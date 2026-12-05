'use client';

// Fil de publications réutilisable (communauté, témoignages…) :
// composer texte + photo/vidéo (upload résumable avec progression), likes,
// commentaires, temps réel, suppression (auteur ou admin).

import { useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { ensureRealtimeAuth } from '@/lib/realtime';
import { uploadResumable } from '@/lib/uploadResumable';
import UploadLeaveGuard from '@/components/UploadLeaveGuard';
import Avatar from '@/components/Avatar';
import RichText from '@/components/RichText';
import ExpandableRichText from '@/components/ExpandableRichText';
import RichTextArea from '@/components/RichTextArea';
import { useRouter } from 'next/navigation';
import { IconHeart, IconChat, IconX, IconCamera, IconFile, IconPin, IconUsers, IconShare } from '@/components/Icons';
import { EmptyState } from '@/components/UI';
import { prettyName } from '@/lib/format';
import { imageUrl, imageSrcSet, compressImage, captureVideoPoster } from '@/lib/community-media';

const supabase = createClient();

// Nombre de publications par page. Avant, le fil chargeait TOUT le canal d'un
// coup (près de 300 posts, dont ~190 avec photo ou vidéo) : la connexion
// saturait et la page ramait. On charge désormais une page à la fois.
const PAGE_SIZE = 15;

export type FeedUser = { id: string; name: string; isAdmin: boolean; avatarUrl: string | null };

type Post = {
  id: string;
  user_id: string;
  channel: string;
  body: string | null;
  media_url: string | null;
  media_type: string | null;
  poster_url?: string | null;
  author_name: string | null;
  author_avatar: string | null;
  created_at: string;
  pinned?: boolean;
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
};

// Tri : les posts épinglés d'abord, puis du plus récent au plus ancien.
function sortPosts(list: Post[]): Post[] {
  return [...list].sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
}

function initialsOf(name: string | null) {
  return (name || 'M').split(/\s+/).map((n) => n[0]).join('').slice(0, 2).toUpperCase();
}

/* Bouton J'aime : cœur qui se remplit en rouge + battement + petit cœur qui s'envole */
function LikeButton({
  liked,
  count,
  size = 18,
  zeroLabel,
  onToggle,
}: {
  liked: boolean;
  count: number;
  size?: number;
  zeroLabel?: string;
  onToggle: () => void;
}) {
  const [burst, setBurst] = useState(0);
  function click() {
    if (!liked) setBurst((n) => n + 1); // on ne fait s'envoler le cœur que quand on aime
    onToggle();
  }
  return (
    <button
      onClick={click}
      className={`flex items-center gap-1.5 transition hover:text-red-500 ${liked ? 'text-red-500' : ''}`}
    >
      <span className="relative inline-flex">
        <IconHeart
          key={liked ? 'on' : 'off'}
          width={size}
          height={size}
          fill={liked ? 'currentColor' : 'none'}
          className={liked ? 'heart-pop' : ''}
        />
        {burst > 0 && (
          <span key={burst} className="heart-float pointer-events-none absolute left-1/2 top-0 text-red-500">
            <IconHeart width={size} height={size} fill="currentColor" />
          </span>
        )}
      </span>
      {count > 0 ? count : zeroLabel ?? 0}
    </button>
  );
}

function timeAgo(iso: string) {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return `il y a ${Math.floor(s / 86400)} j`;
}

export default function Feed({
  me,
  channel,
  canPost = true,
  placeholder = 'Quoi de neuf ?',
  emptyText = "Aucune publication ici pour l'instant.",
}: {
  me: FeedUser;
  channel: string;
  canPost?: boolean;
  placeholder?: string;
  emptyText?: string;
}) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [page, setPage] = useState(0); // 0 = première page
  const [total, setTotal] = useState(0); // nombre total de publications du canal
  const topRef = useRef<HTMLDivElement>(null);
  // Le temps réel doit savoir sur quelle page on est sans se réabonner.
  const pageRef = useRef(0);
  pageRef.current = page;

  async function loadFeed(p: number) {
    setLoading(true);
    const from = p * PAGE_SIZE;
    const { data, count } = await supabase
      .from('community_posts')
      // Mon « j'aime » est récupéré DANS la même requête (un seul aller-retour
      // vers la base au lieu de deux) : sous-sélection filtrée sur moi.
      .select('*, community_likes(count), community_comments(count), my_like:community_likes(user_id)', { count: 'exact' })
      .eq('my_like.user_id', me.id)
      .eq('channel', channel)
      .eq('flagged', false) // les posts signalés (remboursement/révolte) sont masqués
      .order('pinned', { ascending: false }) // épinglés en premier
      .order('created_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    setTotal(count ?? 0);
    const rows = data ?? [];
    setPosts(
      rows.map((p: Record<string, unknown> & { id: string }) => {
        const { my_like, ...rest } = p;
        return {
          ...(rest as unknown as Post),
          likeCount: (p.community_likes as { count: number }[])?.[0]?.count ?? 0,
          commentCount: (p.community_comments as { count: number }[])?.[0]?.count ?? 0,
          likedByMe: Array.isArray(my_like) && my_like.length > 0,
        };
      })
    );
    setLoading(false);
  }

  useEffect(() => {
    loadFeed(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, page]);

  /** Change de page et remonte en haut du fil. */
  function goToPage(p: number) {
    if (p === page) return;
    setPage(p);
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Temps réel : posts, likes et commentaires des autres apparaissent sans recharger
  useEffect(() => {
    void ensureRealtimeAuth();
    const ch = supabase
      .channel(`feed-${channel}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'community_posts', filter: `channel=eq.${channel}` },
        (payload) => {
          const p = payload.new as Post & { flagged?: boolean };
          if (p.flagged) return; // post signalé → ne pas afficher dans le fil
          setTotal((n) => n + 1);
          // Une nouvelle publication va toujours en tête du fil : on ne l'insère
          // donc que si on est sur la première page (sinon on décalerait tout).
          if (pageRef.current !== 0) return;
          setPosts((prev) =>
            prev.some((x) => x.id === p.id)
              ? prev
              : sortPosts([{ ...p, likeCount: 0, commentCount: 0, likedByMe: false }, ...prev]).slice(
                  0,
                  PAGE_SIZE
                )
          );
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'community_posts' },
        (payload) => {
          const id = (payload.old as { id: string }).id;
          setPosts((prev) => {
            if (!prev.some((p) => p.id === id)) return prev;
            setTotal((n) => Math.max(0, n - 1));
            return prev.filter((p) => p.id !== id);
          });
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'community_comments' },
        (payload) => {
          const c = payload.new as { post_id: string };
          setPosts((prev) =>
            prev.map((p) => (p.id === c.post_id ? { ...p, commentCount: p.commentCount + 1 } : p))
          );
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'community_comments' },
        (payload) => {
          // payload.old ne contient post_id que si la réplication l'expose
          const c = payload.old as { post_id?: string };
          if (!c.post_id) return;
          setPosts((prev) =>
            prev.map((p) =>
              p.id === c.post_id ? { ...p, commentCount: Math.max(0, p.commentCount - 1) } : p
            )
          );
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'community_likes' },
        (payload) => {
          const l = payload.new as { post_id: string; user_id: string };
          if (l.user_id === me.id) return; // déjà compté en optimiste
          setPosts((prev) =>
            prev.map((p) => (p.id === l.post_id ? { ...p, likeCount: p.likeCount + 1 } : p))
          );
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'community_likes' },
        (payload) => {
          const l = payload.old as { post_id: string; user_id: string };
          if (l.user_id === me.id) return;
          setPosts((prev) =>
            prev.map((p) =>
              p.id === l.post_id ? { ...p, likeCount: Math.max(0, p.likeCount - 1) } : p
            )
          );
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, me.id]);

  async function deletePost(id: string) {
    if (!confirm('Supprimer cette publication ?')) return;
    const before = posts;
    setPosts((ps) => ps.filter((p) => p.id !== id));
    const { error } = await supabase.from('community_posts').delete().eq('id', id);
    if (error) {
      // Échec serveur : on remet la publication et on prévient.
      setPosts(before);
      setErr('La suppression a échoué. Réessaie.');
      return;
    }
    setTotal((n) => Math.max(0, n - 1));
    // On recharge la page pour la recompléter avec la publication suivante.
    void loadFeed(page);
  }

  async function toggleLike(post: Post) {
    const liked = post.likedByMe;
    setPosts((ps) =>
      ps.map((p) =>
        p.id === post.id ? { ...p, likedByMe: !liked, likeCount: p.likeCount + (liked ? -1 : 1) } : p
      )
    );
    const { error } = liked
      ? await supabase.from('community_likes').delete().eq('post_id', post.id).eq('user_id', me.id)
      : await supabase.from('community_likes').insert({ post_id: post.id, user_id: me.id });
    if (error) {
      // Échec serveur : on annule le like optimiste.
      setPosts((ps) =>
        ps.map((p) =>
          p.id === post.id ? { ...p, likedByMe: liked, likeCount: p.likeCount + (liked ? 1 : -1) } : p
        )
      );
    }
  }

  // Épingler / désépingler (admin) : mise à jour optimiste + reclassement.
  async function togglePin(post: Post) {
    const next = !post.pinned;
    setPosts((ps) => sortPosts(ps.map((p) => (p.id === post.id ? { ...p, pinned: next } : p))));
    const { error } = await supabase.rpc('set_post_pinned', { p_id: post.id, p_pinned: next });
    if (error) {
      setErr("Impossible d'épingler ce post.");
      setPosts((ps) => sortPosts(ps.map((p) => (p.id === post.id ? { ...p, pinned: post.pinned } : p))));
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <div ref={topRef} className="scroll-mt-24" />

      {err && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{err}</p>}

      {canPost && (
        <Composer
          me={me}
          channel={channel}
          placeholder={placeholder}
          onPosted={(p) => {
            setTotal((n) => n + 1);
            // Publier depuis une page suivante : on revient à la page 1, là où
            // la nouvelle publication apparaît.
            if (page !== 0) {
              goToPage(0);
              return;
            }
            setPosts((ps) =>
              ps.some((x) => x.id === p.id) ? ps : sortPosts([p, ...ps]).slice(0, PAGE_SIZE)
            );
          }}
          onError={setErr}
        />
      )}

      {loading && !posts.length ? (
        <p className="py-8 text-center text-sm text-muted">Chargement…</p>
      ) : posts.length ? (
        <>
          {/* Pendant un changement de page, on garde le fil et les boutons en
              place (simplement estompés) : pas de saut ni de page blanche. */}
          <div className={`space-y-4 transition-opacity ${loading ? 'opacity-40' : ''}`}>
            {posts.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                me={me}
                onLike={() => toggleLike(p)}
                onDelete={() => deletePost(p.id)}
                onTogglePin={() => togglePin(p)}
              />
            ))}
          </div>

          <Pagination page={page} pageCount={pageCount} total={total} onGo={goToPage} />
        </>
      ) : (
        <EmptyState
          Icon={IconUsers}
          title={emptyText}
          text={canPost ? 'Sois le premier à publier !' : 'Reviens bientôt, ça arrive.'}
        />
      )}
    </>
  );
}

/* ---------- Pagination ---------- */
/** Numéros de page à afficher, avec des « … » quand il y en a beaucoup. */
function pageNumbers(page: number, pageCount: number): (number | '…')[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i);
  const out: (number | '…')[] = [0];
  const start = Math.max(1, page - 1);
  const end = Math.min(pageCount - 2, page + 1);
  if (start > 1) out.push('…');
  for (let i = start; i <= end; i++) out.push(i);
  if (end < pageCount - 2) out.push('…');
  out.push(pageCount - 1);
  return out;
}

function Pagination({
  page,
  pageCount,
  total,
  onGo,
}: {
  page: number;
  pageCount: number;
  total: number;
  onGo: (p: number) => void;
}) {
  if (pageCount <= 1) return null;
  const btn =
    'grid h-9 min-w-9 shrink-0 place-items-center rounded-lg px-2.5 text-sm font-semibold transition disabled:opacity-40';

  return (
    <nav className="mt-6 flex flex-col items-center gap-3" aria-label="Pages du fil">
      {/* Sur mobile, les numéros passent à la ligne au lieu de déborder */}
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <button
          onClick={() => onGo(page - 1)}
          disabled={page === 0}
          className={`${btn} border border-line bg-white text-ink hover:bg-black/[0.03] disabled:hover:bg-white`}
          aria-label="Page précédente"
        >
          ‹
        </button>

        <span className="flex flex-wrap items-center justify-center gap-1.5">
          {pageNumbers(page, pageCount).map((n, i) =>
            n === '…' ? (
              <span key={`gap-${i}`} className="px-1 text-sm text-muted">
                …
              </span>
            ) : (
              <button
                key={n}
                onClick={() => onGo(n)}
                aria-current={n === page ? 'page' : undefined}
                className={`${btn} ${
                  n === page
                    ? 'bg-ink text-white'
                    : 'border border-line bg-white text-muted hover:bg-black/[0.03] hover:text-ink'
                }`}
              >
                {n + 1}
              </button>
            )
          )}
        </span>

        <button
          onClick={() => onGo(page + 1)}
          disabled={page >= pageCount - 1}
          className={`${btn} border border-line bg-white text-ink hover:bg-black/[0.03] disabled:hover:bg-white`}
          aria-label="Page suivante"
        >
          ›
        </button>
      </div>

      <p className="text-xs text-muted">
        Page {page + 1} sur {pageCount} · {total.toLocaleString('fr-FR')} publication
        {total > 1 ? 's' : ''}
      </p>
    </nav>
  );
}

/* ---------- Composer ---------- */
function Composer({
  me,
  channel,
  placeholder,
  onPosted,
  onError,
}: {
  me: FeedUser;
  channel: string;
  placeholder: string;
  onPosted: (p: Post) => void;
  onError: (m: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [body, setBody] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ url: string; type: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function mediaKind(f: File): 'video' | 'image' | 'pdf' {
    if (f.type.startsWith('video')) return 'video';
    if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) return 'pdf';
    return 'image';
  }

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    setFile(f);
    setPreview(f ? { url: URL.createObjectURL(f), type: mediaKind(f), name: f.name } : null);
  }

  async function publish() {
    if (!body.trim() && !file) return;
    setBusy(true);
    try {
      let media_url: string | null = null;
      let media_type: string | null = null;
      let poster_url: string | null = null;
      if (file) {
        media_type = mediaKind(file);
        setProgress(0);
        // Photo : réduite côté navigateur (1 920 px max, JPEG) → envoi 5 à 10× plus léger
        const toSend = media_type === 'image' ? await compressImage(file) : file;
        const ext = toSend.name.split('.').pop() || 'bin';
        const id = crypto.randomUUID();
        const path = `${me.id}/${id}.${ext}`;
        await uploadResumable('community-media', path, toSend, setProgress);
        media_url = supabase.storage.from('community-media').getPublicUrl(path).data.publicUrl;
        // Vidéo : on capture une vignette pour l'afficher instantanément dans le fil
        if (media_type === 'video' && preview) {
          const poster = await captureVideoPoster(preview.url).catch(() => null);
          if (poster) {
            const posterPath = `${me.id}/${id}.poster.jpg`;
            const { error: pe } = await supabase.storage
              .from('community-media')
              .upload(posterPath, poster, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: true });
            if (!pe) poster_url = supabase.storage.from('community-media').getPublicUrl(posterPath).data.publicUrl;
          }
        }
      }
      const { data, error } = await supabase
        .from('community_posts')
        .insert({
          user_id: me.id,
          channel,
          body: body.trim() || null,
          media_url,
          media_type,
          poster_url,
          author_name: me.name,
          author_avatar: me.avatarUrl,
        })
        .select('*')
        .single();
      if (error) throw new Error(error.message);
      const row = data as Post & { flagged?: boolean };
      setBody('');
      setFile(null);
      setPreview(null);
      if (row.flagged) {
        // Post auto-signalé (remboursement / mécontentement) : masqué du fil,
        // en attente de vérification par l'équipe. On ne l'ajoute pas au fil.
        setNotice(
          "Ta publication a bien été envoyée. Elle sera vérifiée par l'équipe avant d'apparaître dans le fil.",
        );
        return;
      }
      onPosted({ ...(row as Post), likeCount: 0, commentCount: 0, likedByMe: false });
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Échec de la publication.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <div className="card mb-5 p-4">
      <UploadLeaveGuard active={progress !== null} title="Envoi du fichier en cours" message="Ta pièce jointe n'a pas fini de se charger. Si tu quittes maintenant, ta publication ne sera pas envoyée." />
      {notice && (
        <div className="mb-3 rounded-lg bg-black/[0.04] px-3 py-2 text-sm text-ink">{notice}</div>
      )}
      <div className="flex items-start gap-3">
        <Avatar initials={initialsOf(me.name)} src={me.avatarUrl} size={40} />
        <div className="flex-1">
          <RichTextArea
            value={body}
            onChange={(v) => {
              setBody(v);
              if (notice) setNotice(null);
            }}
            placeholder={placeholder}
            minHeightClass="min-h-[70px]"
          />
          {preview && (
            <div className="relative mt-3 overflow-hidden rounded-lg border border-line">
              {preview.type === 'video' ? (
                <video src={preview.url} controls className="max-h-72 w-full bg-ink" />
              ) : preview.type === 'pdf' ? (
                <div className="flex items-center gap-3 bg-black/[0.02] p-4">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-red-50 text-red-600">
                    <IconFile width={20} height={20} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-ink">{preview.name}</span>
                    <span className="block text-xs text-muted">Document PDF</span>
                  </span>
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview.url} alt="" className="max-h-72 w-full object-cover" />
              )}
              <button
                onClick={() => {
                  setFile(null);
                  setPreview(null);
                }}
                className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-black/60 text-white"
                aria-label="Retirer"
              >
                <IconX width={16} height={16} />
              </button>
            </div>
          )}
          {progress !== null && (
            <div className="mt-3">
              <div className="mb-1 flex justify-between text-xs font-medium text-muted">
                <span>Envoi du média…</span>
                <span className="text-ink">{progress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.07]">
                <div className="h-full rounded-full bg-ink transition-all" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}
          <div className="mt-3 flex items-center justify-between">
            <button type="button" onClick={() => fileRef.current?.click()} className="btn-outline" disabled={busy}>
              <IconCamera width={18} height={18} /> Photo, vidéo ou PDF
            </button>
            <input ref={fileRef} type="file" accept="image/*,video/*,application/pdf" className="hidden" onChange={pick} />
            <button onClick={publish} disabled={busy || (!body.trim() && !file)} className="btn-primary disabled:opacity-60">
              {busy ? 'Publication…' : 'Publier'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- Carte de publication ---------- */
function PostCard({
  post,
  me,
  onLike,
  onDelete,
  onTogglePin,
  defaultOpenComments = false,
}: {
  post: Post;
  me: FeedUser;
  onLike: () => void;
  onDelete: () => void;
  onTogglePin: () => void;
  defaultOpenComments?: boolean;
}) {
  const [showComments, setShowComments] = useState(defaultOpenComments);
  const [copied, setCopied] = useState(false);
  const canDelete = post.user_id === me.id || me.isAdmin;

  // Partage : lien direct vers la publication (feuille de partage native sur
  // téléphone — WhatsApp… — sinon copie du lien). Seuls les membres connectés
  // pourront ouvrir le lien (page protégée).
  async function share() {
    const url = `${window.location.origin}/post/${post.id}`;
    const title = `Publication de ${prettyName(post.author_name)} — L'École des Freelances`;
    // Feuille de partage native seulement sur ÉCRAN TACTILE (WhatsApp & co) ;
    // sur ordinateur, copier le lien est plus pratique.
    const isTouch = window.matchMedia('(pointer: coarse)').matches;
    if (isTouch && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url });
        return;
      } catch {
        return; // partage annulé par l'utilisateur
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt('Copie ce lien :', url);
    }
  }

  return (
    <div
      className={`card p-5 transition-shadow duration-200 hover:shadow-[0_6px_24px_rgba(0,0,0,0.07)] ${
        post.pinned ? 'ring-1 ring-amber-300' : ''
      }`}
    >
      {post.pinned && (
        <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-amber-600">
          <IconPin width={13} height={13} /> Épinglé
        </p>
      )}
      <div className="flex items-center gap-3">
        <Avatar initials={initialsOf(post.author_name)} src={post.author_avatar} size={42} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold text-ink">{prettyName(post.author_name)}</p>
          <p className="text-xs text-muted">{timeAgo(post.created_at)}</p>
        </div>
        {me.isAdmin && (
          <button
            onClick={onTogglePin}
            className={`grid h-8 w-8 place-items-center rounded-lg transition ${
              post.pinned ? 'bg-amber-100 text-amber-600' : 'text-muted hover:bg-black/[0.05] hover:text-ink'
            }`}
            aria-label={post.pinned ? 'Désépingler' : 'Épingler'}
            title={post.pinned ? 'Désépingler' : 'Épingler en haut du fil'}
          >
            <IconPin width={16} height={16} />
          </button>
        )}
        {canDelete && (
          <button
            onClick={onDelete}
            className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-red-50 hover:text-red-600"
            aria-label="Supprimer"
          >
            <IconX width={16} height={16} />
          </button>
        )}
      </div>

      {post.body && (
        <ExpandableRichText text={post.body} className="mt-3 text-sm leading-relaxed text-ink" />
      )}

      {post.media_url && (
        <div className="mt-3 overflow-hidden rounded-lg border border-line">
          {post.media_type === 'video' ? (
            /* preload="none" : la vidéo ne se télécharge QUE si l'élève la lance */
            <video
              src={post.media_url}
              poster={post.poster_url ? imageUrl(post.poster_url, 900) : undefined}
              controls
              preload="none"
              playsInline
              className="max-h-[470px] w-full bg-ink"
            />
          ) : post.media_type === 'pdf' ? (
            <a
              href={post.media_url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-3 bg-black/[0.02] p-4 transition hover:bg-black/[0.04]"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-red-50 text-red-600">
                <IconFile width={20} height={20} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-ink">Document PDF</span>
                <span className="block text-xs text-muted">Appuie pour ouvrir ou télécharger</span>
              </span>
            </a>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            // Hauteur contenue façon LinkedIn ; clic = image en grand
            <a href={imageUrl(post.media_url, 1600, 82)} target="_blank" rel="noopener noreferrer" title="Voir l'image en grand">
              {/* loading="lazy" : l'image n'est téléchargée qu'en arrivant à l'écran */}
              {/* Image redimensionnée + WebP par Supabase (≈ 100 Ko au lieu de 1 à 8 Mo) */}
              <img
                src={imageUrl(post.media_url, 800)}
                srcSet={imageSrcSet(post.media_url)}
                sizes="(max-width: 768px) 100vw, 700px"
                alt={`Image partagée par ${prettyName(post.author_name)}`}
                loading="lazy"
                decoding="async"
                className="max-h-[470px] w-full object-cover transition hover:opacity-95"
              />
            </a>
          )}
        </div>
      )}

      <div className="mt-4 flex items-center gap-5 border-t border-line pt-3 text-sm font-semibold text-muted">
        <LikeButton liked={post.likedByMe} count={post.likeCount} zeroLabel="J'aime" onToggle={onLike} />
        <button onClick={() => setShowComments((v) => !v)} className="flex items-center gap-1.5 transition hover:text-ink">
          <IconChat width={18} height={18} /> {post.commentCount > 0 ? post.commentCount : 'Commenter'}
        </button>
        <button
          onClick={share}
          className={`flex items-center gap-1.5 transition hover:text-ink ${copied ? 'text-green-600' : ''}`}
          title="Partager cette publication"
        >
          <IconShare width={17} height={17} /> {copied ? 'Lien copié ✅' : 'Partager'}
        </button>
      </div>

      {showComments && <PostComments postId={post.id} me={me} />}
    </div>
  );
}

/* ---------- Commentaires d'une publication ---------- */
type PostComment = {
  id: string;
  parent_id: string | null;
  author_name: string | null;
  body: string;
  user_id: string;
  created_at: string;
  likeCount: number;
  likedByMe: boolean;
};

// Champ de saisie réutilisable (commentaire racine ou réponse)
function CommentInput({
  me,
  placeholder,
  autoFocus = false,
  small = false,
  onSubmit,
}: {
  me: FeedUser;
  placeholder: string;
  autoFocus?: boolean;
  small?: boolean;
  onSubmit: (text: string) => Promise<void>;
}) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);

  async function send() {
    const text = body.trim();
    if (!text || busy) return;
    setBusy(true);
    await onSubmit(text);
    setBody('');
    setBusy(false);
  }

  return (
    <div className="flex items-start gap-2">
      <Avatar initials={initialsOf(me.name)} src={me.avatarUrl} size={small ? 26 : 32} />
      <div className="flex-1">
        <input
          value={body}
          autoFocus={autoFocus}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
          className="input"
          placeholder={placeholder}
        />
      </div>
      <button onClick={send} disabled={busy || !body.trim()} className="btn-primary disabled:opacity-60">
        Envoyer
      </button>
    </div>
  );
}

// Nombre de commentaires visibles d'emblée, puis ajoutés à chaque « Voir plus »
const FIRST_COMMENTS = 3;
const MORE_COMMENTS = 10;
const FIRST_REPLIES = 2;

function PostComments({ postId, me }: { postId: string; me: FeedUser }) {
  const [comments, setComments] = useState<PostComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  // Affichage progressif : quelques commentaires d'abord, « Voir plus » pour la suite
  const [rootLimit, setRootLimit] = useState(FIRST_COMMENTS);
  const [openReplies, setOpenReplies] = useState<Set<string>>(new Set());
  // Ce que j'écris pendant la visite reste toujours visible, même au-delà de la limite
  const [mine, setMine] = useState<Set<string>>(new Set());

  useEffect(() => {
    let active = true;
    (async () => {
      const { data } = await supabase
        .from('community_comments')
        .select('id, parent_id, author_name, body, user_id, created_at, community_comment_likes(count), my_like:community_comment_likes(user_id)')
        .eq('my_like.user_id', me.id)
        .eq('post_id', postId)
        .order('created_at', { ascending: true });
      const rows = data ?? [];
      if (active) {
        setComments(
          rows.map((c: Record<string, unknown> & { id: string }) => {
            const { my_like, ...rest } = c;
            return {
              ...(rest as unknown as PostComment),
              likeCount: (c.community_comment_likes as { count: number }[])?.[0]?.count ?? 0,
              likedByMe: Array.isArray(my_like) && my_like.length > 0,
            };
          })
        );
        setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [postId, me.id]);

  // Temps réel : commentaires, réponses et likes des autres membres
  useEffect(() => {
    void ensureRealtimeAuth();
    const ch = supabase
      .channel(`comments-${postId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'community_comments', filter: `post_id=eq.${postId}` },
        (payload) => {
          const c = payload.new as PostComment;
          setComments((prev) =>
            prev.some((x) => x.id === c.id) ? prev : [...prev, { ...c, likeCount: 0, likedByMe: false }]
          );
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'community_comments' },
        (payload) => {
          const id = (payload.old as { id: string }).id;
          setComments((prev) => prev.filter((c) => c.id !== id && c.parent_id !== id));
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'community_comment_likes' },
        (payload) => {
          const l = payload.new as { comment_id: string; user_id: string };
          if (l.user_id === me.id) return;
          setComments((prev) =>
            prev.map((c) => (c.id === l.comment_id ? { ...c, likeCount: c.likeCount + 1 } : c))
          );
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'community_comment_likes' },
        (payload) => {
          const l = payload.old as { comment_id: string; user_id: string };
          if (l.user_id === me.id) return;
          setComments((prev) =>
            prev.map((c) =>
              c.id === l.comment_id ? { ...c, likeCount: Math.max(0, c.likeCount - 1) } : c
            )
          );
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [postId, me.id]);

  async function add(text: string, parentId: string | null) {
    const { data, error } = await supabase
      .from('community_comments')
      .insert({ post_id: postId, user_id: me.id, author_name: me.name, body: text, parent_id: parentId })
      .select('id, parent_id, author_name, body, user_id, created_at')
      .single();
    if (!error && data) {
      setComments((c) =>
        c.some((x) => x.id === data.id) ? c : [...c, { ...(data as PostComment), likeCount: 0, likedByMe: false }]
      );
      setMine((m) => new Set(m).add(data.id));
      setReplyTo(null);
    }
  }

  async function del(id: string) {
    // On retire le commentaire et ses réponses (cascade en base)
    const before = comments;
    setComments((c) => c.filter((x) => x.id !== id && x.parent_id !== id));
    const { error } = await supabase.from('community_comments').delete().eq('id', id);
    if (error) setComments(before); // échec serveur : on remet le commentaire
  }

  async function toggleLike(c: PostComment) {
    const liked = c.likedByMe;
    setComments((list) =>
      list.map((x) =>
        x.id === c.id ? { ...x, likedByMe: !liked, likeCount: x.likeCount + (liked ? -1 : 1) } : x
      )
    );
    const { error } = liked
      ? await supabase
          .from('community_comment_likes')
          .delete()
          .eq('comment_id', c.id)
          .eq('user_id', me.id)
      : await supabase.from('community_comment_likes').insert({ comment_id: c.id, user_id: me.id });
    if (error) {
      // Échec serveur : on annule le like optimiste.
      setComments((list) =>
        list.map((x) =>
          x.id === c.id ? { ...x, likedByMe: liked, likeCount: x.likeCount + (liked ? 1 : -1) } : x
        )
      );
    }
  }

  const roots = comments.filter((c) => !c.parent_id);
  const repliesOf = (id: string) =>
    comments
      .filter((c) => c.parent_id === id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));

  // Les premiers commentaires + ceux que je viens d'écrire
  const shownRoots = roots.filter((c, i) => i < rootLimit || mine.has(c.id));
  const hiddenRoots = roots.length - shownRoots.length;

  return (
    <div className="mt-4 border-t border-line pt-4">
      <CommentInput me={me} placeholder="Écrire un commentaire…" onSubmit={(t) => add(t, null)} />

      <div className="mt-4 space-y-4">
        {loading ? (
          <p className="text-xs text-muted">Chargement…</p>
        ) : (
          shownRoots.map((c) => {
            const replies = repliesOf(c.id);
            const allOpen = openReplies.has(c.id);
            const shownReplies = allOpen
              ? replies
              : replies.filter((r, i) => i < FIRST_REPLIES || mine.has(r.id));
            const hiddenReplies = replies.length - shownReplies.length;
            return (
            <div key={c.id}>
              <CommentRow
                c={c}
                me={me}
                isReplying={replyTo === c.id}
                onLike={() => toggleLike(c)}
                onReply={() => setReplyTo((v) => (v === c.id ? null : c.id))}
                onDelete={() => del(c.id)}
              />

              {/* Réponses */}
              {(replies.length > 0 || replyTo === c.id) && (
                <div className="ml-5 mt-3 space-y-3 border-l-2 border-line pl-3 sm:ml-8 sm:pl-4">
                  {shownReplies.map((r) => (
                    <CommentRow
                      key={r.id}
                      c={r}
                      me={me}
                      small
                      onLike={() => toggleLike(r)}
                      onDelete={() => del(r.id)}
                    />
                  ))}
                  {hiddenReplies > 0 && (
                    <button
                      onClick={() => setOpenReplies((s) => new Set(s).add(c.id))}
                      className="text-xs font-semibold text-muted transition hover:text-ink"
                    >
                      Voir {hiddenReplies === 1 ? "l'autre réponse" : `les ${hiddenReplies} autres réponses`}
                    </button>
                  )}
                  {replyTo === c.id && (
                    <CommentInput
                      me={me}
                      small
                      autoFocus
                      placeholder={`Répondre à ${prettyName(c.author_name)}…`}
                      onSubmit={(t) => add(t, c.id)}
                    />
                  )}
                </div>
              )}
            </div>
            );
          })
        )}
      </div>

      {!loading && hiddenRoots > 0 && (
        <button
          onClick={() => setRootLimit((n) => n + MORE_COMMENTS)}
          className="mt-4 w-full rounded-lg bg-black/[0.03] py-2.5 text-sm font-semibold text-ink transition hover:bg-black/[0.06]"
        >
          Voir plus de commentaires ({hiddenRoots})
        </button>
      )}
    </div>
  );
}

/* ---------- Une ligne de commentaire (racine ou réponse) ---------- */
function CommentRow({
  c,
  me,
  small = false,
  isReplying = false,
  onLike,
  onReply,
  onDelete,
}: {
  c: PostComment;
  me: FeedUser;
  small?: boolean;
  isReplying?: boolean;
  onLike: () => void;
  onReply?: () => void;
  onDelete: () => void;
}) {
  const canDelete = c.user_id === me.id || me.isAdmin;
  return (
    <div className="flex items-start gap-2">
      <Avatar initials={initialsOf(c.author_name)} size={small ? 26 : 30} />
      <div className="min-w-0 flex-1">
        <div className="rounded-lg bg-black/[0.03] px-3 py-2">
          <p className="text-xs font-semibold text-ink">{prettyName(c.author_name)}</p>
          <p className="whitespace-pre-line text-sm text-ink">
            <RichText text={c.body} />
          </p>
        </div>
        {/* Actions : like + répondre */}
        <div className="mt-1 flex items-center gap-4 pl-1 text-xs font-semibold text-muted">
          <LikeButton liked={c.likedByMe} count={c.likeCount} size={14} zeroLabel="J'aime" onToggle={onLike} />
          {onReply && (
            <button onClick={onReply} className={`transition hover:text-ink ${isReplying ? 'text-ink' : ''}`}>
              Répondre
            </button>
          )}
        </div>
      </div>
      {canDelete && (
        <button onClick={onDelete} className="mt-1 text-muted hover:text-red-600" aria-label="Supprimer">
          <IconX width={14} height={14} />
        </button>
      )}
    </div>
  );
}

/* ---------- Vue d'une publication seule (lien partagé /post/[id]) ---------- */
export function SinglePostView({ me, postId }: { me: FeedUser; postId: string }) {
  const router = useRouter();
  const [post, setPost] = useState<Post | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const { data } = await supabase
        .from('community_posts')
        .select('*, community_likes(count), community_comments(count)')
        .eq('id', postId)
        .eq('flagged', false)
        .maybeSingle();
      if (!active) return;
      if (!data) {
        setPost(null);
        setLoading(false);
        return;
      }
      const { data: myl } = await supabase
        .from('community_likes')
        .select('post_id')
        .eq('user_id', me.id)
        .eq('post_id', postId);
      if (!active) return;
      const p = data as Record<string, unknown> & { id: string };
      setPost({
        ...(p as unknown as Post),
        likeCount: (p.community_likes as { count: number }[])?.[0]?.count ?? 0,
        commentCount: (p.community_comments as { count: number }[])?.[0]?.count ?? 0,
        likedByMe: (myl ?? []).length > 0,
      });
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [postId, me.id]);

  const backHref = '/communaute';

  async function toggleLike() {
    if (!post) return;
    const liked = post.likedByMe;
    setPost({ ...post, likedByMe: !liked, likeCount: post.likeCount + (liked ? -1 : 1) });
    const { error } = liked
      ? await supabase.from('community_likes').delete().eq('post_id', post.id).eq('user_id', me.id)
      : await supabase.from('community_likes').insert({ post_id: post.id, user_id: me.id });
    if (error) setPost({ ...post, likedByMe: liked, likeCount: post.likeCount });
  }

  async function deletePost() {
    if (!post) return;
    if (!confirm('Supprimer cette publication ?')) return;
    const { error } = await supabase.from('community_posts').delete().eq('id', post.id);
    if (error) return setErr('La suppression a échoué. Réessaie.');
    router.push(backHref);
  }

  async function togglePin() {
    if (!post) return;
    const next = !post.pinned;
    setPost({ ...post, pinned: next });
    const { error } = await supabase.rpc('set_post_pinned', { p_id: post.id, p_pinned: next });
    if (error) setPost({ ...post, pinned: !next });
  }

  if (loading) {
    return (
      <div className="card animate-pulse p-5">
        <div className="h-5 w-40 rounded bg-black/[0.06]" />
        <div className="mt-3 h-4 w-full rounded bg-black/[0.05]" />
        <div className="mt-2 h-4 w-2/3 rounded bg-black/[0.05]" />
      </div>
    );
  }

  if (!post) {
    return (
      <EmptyState
        Icon={IconUsers}
        title="Publication introuvable"
        text="Elle a peut-être été supprimée. Retourne dans la communauté pour voir les dernières publications."
      />
    );
  }

  return (
    <>
      {err && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{err}</p>}
      <PostCard
        post={post}
        me={me}
        onLike={toggleLike}
        onDelete={deletePost}
        onTogglePin={togglePin}
        defaultOpenComments
      />
    </>
  );
}

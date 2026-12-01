'use client';

import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/UI';
import { IconSearch, IconBriefcase, IconClock, IconArrowRight, IconChevronDown, IconShield } from '@/components/Icons';
import { CATEGORIES, LEVELS, SOURCES, type Opportunity } from '@/lib/opportunites-meta';

const COLORS: Record<string, string> = {
  copywriting: 'bg-amber-50 text-amber-800',
  site_web: 'bg-violet-50 text-violet-700',
  visuels: 'bg-pink-50 text-pink-700',
  video: 'bg-red-50 text-red-700',
  reseaux_sociaux: 'bg-emerald-50 text-emerald-700',
  marketing: 'bg-sky-50 text-sky-700',
  autres: 'bg-black/[0.05] text-muted',
};

const PAGE = 24;
const H = 60 * 60 * 1000;

function ilYa(iso: string, now: number): string {
  const d = now - new Date(iso).getTime();
  if (d < 5 * 60 * 1000) return "à l'instant";
  if (d < H) return `il y a ${Math.round(d / 60000)} min`;
  if (d < 24 * H) return `il y a ${Math.round(d / H)} h`;
  if (d < 48 * H) return 'hier';
  if (d < 30 * 24 * H) return `il y a ${Math.round(d / (24 * H))} jours`;
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
}

function normalise(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export default function OpportunitesClient({ items, lastUpdate }: { items: Opportunity[]; lastUpdate: string | null }) {
  const [cat, setCat] = useState<string>('toutes');
  const [lang, setLang] = useState<'toutes' | 'fr' | 'en'>('toutes');
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [now] = useState(() => Date.now());

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const o of items) if (lang === 'toutes' || o.language === lang) c[o.category] = (c[o.category] ?? 0) + 1;
    return c;
  }, [items, lang]);

  const filtered = useMemo(() => {
    const words = normalise(q).split(/\s+/).filter(Boolean);
    const list = items.filter((o) => {
      if (cat !== 'toutes' && o.category !== cat) return false;
      if (lang !== 'toutes' && o.language !== lang) return false;
      if (!words.length) return true;
      const hay = normalise(`${o.title} ${o.summary ?? ''} ${o.skills.join(' ')}`);
      return words.every((w) => hay.includes(w));
    });
    // Mission épinglée : en tête de l'onglet de sa catégorie.
    if (cat === 'toutes') return list;
    return [...list.filter((o) => o.pinned), ...list.filter((o) => !o.pinned)];
  }, [items, cat, lang, q]);

  const nouvelles = items.filter((o) => now - new Date(o.published_at).getTime() < 7 * 24 * H).length;
  const total = lang === 'toutes' ? items.length : items.filter((o) => o.language === lang).length;
  const reset = (fn: () => void) => {
    fn();
    setShown(PAGE);
  };

  return (
    <>
      <PageHeader
        title="Opportunités de missions hors plateforme"
        subtitle="De vraies missions publiées par des clients sur d'autres sites. La liste est mise à jour chaque jour, et les missions fermées sont retirées."
      />

      {/* Chiffres clés */}
      <div className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
        <div className="card p-3 sm:p-4">
          <p className="text-xl font-bold text-ink sm:text-2xl">{items.length}</p>
          <p className="text-[11px] leading-tight text-muted sm:text-xs">missions ouvertes</p>
        </div>
        <div className="card p-3 sm:p-4">
          <p className="text-xl font-bold text-emerald-600 sm:text-2xl">{nouvelles}</p>
          <p className="text-[11px] leading-tight text-muted sm:text-xs">nouvelles cette semaine</p>
        </div>
        <div className="card p-3 sm:p-4">
          <p className="text-sm font-bold text-ink sm:text-base">{lastUpdate ? ilYa(lastUpdate, now) : '—'}</p>
          <p className="text-[11px] leading-tight text-muted sm:text-xs">dernière mise à jour</p>
        </div>
      </div>

      {/* Mode d'emploi */}
      <details className="card group mb-5 overflow-hidden">
        <summary className="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-violet-50 text-violet-600">
            <IconBriefcase width={18} height={18} />
          </span>
          <span className="flex-1 text-sm font-semibold text-ink">Comment décrocher une de ces missions ?</span>
          <IconChevronDown width={18} height={18} className="text-muted transition group-open:rotate-180" />
        </summary>
        <div className="border-t border-line px-4 pb-4 pt-3 text-sm text-ink">
          <ol className="space-y-2.5">
            {[
              <>Choisis une mission qui correspond à <b>ce que tu sais déjà faire</b>.</>,
              <>Clique sur <b>« Voir la mission »</b> : tu arrives sur le site où le client l&apos;a publiée (Codeur, Freelancer…).</>,
              <>Crée ton compte gratuit sur ce site (une seule fois), puis <b>lis toute l&apos;annonce</b>.</>,
              <>
                Envoie une <b>proposition personnalisée</b> : montre que tu as compris le besoin, propose un exemple ou une idée, donne
                ton prix et ton délai. Réponds vite, les premiers sont souvent les plus lus.
              </>,
            ].map((t, i) => (
              <li key={i} className="flex gap-3">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink text-[12px] font-bold text-white">{i + 1}</span>
                <span className="pt-0.5">{t}</span>
              </li>
            ))}
          </ol>
          <p className="mt-3 flex gap-2 rounded-lg bg-amber-50 p-3 text-[13px] text-amber-900">
            <IconShield width={16} height={16} className="mt-0.5 shrink-0" />
            <span>
              Ne paie jamais pour obtenir une mission, et reste sur le site de la mission pour être payé en sécurité.
            </span>
          </p>
        </div>
      </details>

      {/* Filtres */}
      <div className="mb-4 space-y-2.5">
        <label className="flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-2.5 focus-within:border-ink/30">
          <IconSearch width={18} height={18} className="shrink-0 text-muted" />
          <input
            value={q}
            onChange={(e) => reset(() => setQ(e.target.value))}
            placeholder="Rechercher : logo, WordPress, article…"
            className="w-full bg-transparent text-[15px] text-ink outline-none placeholder:text-muted/70"
          />
        </label>

        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
          {[{ key: 'toutes', short: 'Toutes' }, ...CATEGORIES].map((c) => {
            const n = c.key === 'toutes' ? total : counts[c.key] ?? 0;
            const active = cat === c.key;
            return (
              <button
                key={c.key}
                onClick={() => reset(() => setCat(c.key))}
                className={`shrink-0 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition ${
                  active ? 'border-ink bg-ink text-white' : 'border-line bg-white text-ink hover:border-ink/30'
                }`}
              >
                {c.short} <span className={active ? 'text-white/70' : 'text-muted'}>{n}</span>
              </button>
            );
          })}
        </div>

        <div className="flex rounded-lg bg-black/[0.05] p-0.5 text-[13px] font-semibold sm:inline-flex">
          {([
            ['toutes', 'Toutes'],
            ['fr', 'Français'],
            ['en', 'Anglais'],
          ] as const).map(([k, l]) => (
            <button
              key={k}
              onClick={() => reset(() => setLang(k))}
              className={`flex-1 rounded-md px-3 py-1.5 transition sm:flex-none ${lang === k ? 'bg-white text-ink shadow-card' : 'text-muted'}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      <p className="mb-3 text-[13px] text-muted">
        {filtered.length} mission{filtered.length > 1 ? 's' : ''} · de la plus récente à la plus ancienne
      </p>

      {/* Liste */}
      {filtered.length ? (
        <div className="space-y-3">
          {filtered.slice(0, shown).map((o) => (
            <Card key={o.id} o={o} now={now} />
          ))}
          {shown < filtered.length && (
            <button onClick={() => setShown((s) => s + PAGE)} className="btn btn-outline w-full py-3">
              Voir plus de missions ({filtered.length - shown} restantes)
            </button>
          )}
        </div>
      ) : (
        <div className="card p-8 text-center">
          <p className="font-semibold text-ink">
            {items.length ? 'Aucune mission ne correspond à ta recherche' : 'Les premières missions arrivent très bientôt'}
          </p>
          <p className="mt-1 text-sm text-muted">
            {items.length ? 'Essaie une autre catégorie ou un autre mot-clé.' : 'Reviens dans quelques heures.'}
          </p>
        </div>
      )}
    </>
  );
}

function Card({ o, now }: { o: Opportunity; now: number }) {
  const cat = CATEGORIES.find((c) => c.key === o.category);
  const recent = now - new Date(o.published_at).getTime() < 48 * H;
  const source = SOURCES[o.source]?.label ?? o.source;
  return (
    <article className="card p-4 transition hover:border-[#e0e0de] hover:shadow-soft sm:p-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${COLORS[o.category] ?? COLORS.autres}`}>
          {cat?.short ?? 'Autres'}
        </span>
        {recent && (
          <span className="rounded-md bg-emerald-500 px-2 py-0.5 text-[11px] font-bold text-white">Nouveau</span>
        )}
        {o.language === 'en' && (
          <span className="rounded-md bg-black/[0.05] px-2 py-0.5 text-[11px] font-semibold text-muted">En anglais</span>
        )}
        {o.level === 'debutant' && (
          <span className="rounded-md bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700">{LEVELS.debutant}</span>
        )}
      </div>

      <h3 className="mt-2 text-[15px] font-bold leading-snug text-ink sm:text-base">{o.title}</h3>
      {o.summary && <p className="mt-1 text-sm leading-relaxed text-muted">{o.summary}</p>}

      {o.skills.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {o.skills.map((s) => (
            <span key={s} className="rounded-full border border-line px-2 py-0.5 text-[11px] font-medium text-ink/80">
              {s}
            </span>
          ))}
        </div>
      )}

      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3 rounded-lg bg-black/[0.025] p-3 text-[12.5px]">
        <div className="col-span-2 sm:col-span-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted/80">Budget</p>
          <p className="font-semibold text-ink">{o.budget || 'À discuter avec le client'}</p>
          {o.budget_fcfa && <p className="text-muted">{o.budget_fcfa}</p>}
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted/80">Publiée</p>
          <p className="flex items-center gap-1 font-medium text-ink">
            <IconClock width={13} height={13} className="text-muted" />
            {ilYa(o.published_at, now)}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted/80">Sur</p>
          <p className="font-medium text-ink">{source}</p>
          {typeof o.bids_count === 'number' && (
            <p className={o.bids_count <= 10 ? 'font-semibold text-emerald-600' : 'text-muted'}>
              {o.bids_count <= 10 ? 'Peu de concurrence' : `${o.bids_count} candidats`}
            </p>
          )}
        </div>
      </div>

      <a
        href={o.url}
        target="_blank"
        rel="noopener noreferrer"
        className="btn btn-primary mt-3 flex w-full items-center justify-center gap-2 py-2.5 sm:w-auto sm:px-5"
      >
        Voir la mission <IconArrowRight width={16} height={16} />
      </a>
    </article>
  );
}

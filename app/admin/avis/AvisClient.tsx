'use client';

// Avis élèves : synthèse recalculée en direct (chaque nouvelle réponse
// rafraîchit la page) + toutes les réponses détaillées.

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { ensureRealtimeAuth } from '@/lib/realtime';
import { CLIENTS, LAUNCHED, REVENUE, SKILLS, distribution, labelOf, type FeedbackRow, type Option } from '@/lib/feedback';
import { prettyName, timeAgo } from '@/lib/format';
import Avatar from '@/components/Avatar';

const supabase = createClient();

// Bas de fourchette de chaque tranche (pour un cumul « au minimum »)
const CLIENTS_MIN: Record<string, number> = { '0': 0, '1': 1, '2-5': 2, '6-10': 6, '10+': 11 };
const REVENUE_MIN: Record<string, number> = { '0': 0, '<50k': 0, '50-200k': 50_000, '200-500k': 200_000, '500k-1M': 500_000, '1M+': 1_000_000 };

function initials(name: string) {
  return name.split(/\s+/).map((n) => n[0]).join('').slice(0, 2).toUpperCase();
}
const fmt = (n: number) => n.toLocaleString('fr-FR');

function Bars({ title, data }: { title: string; data: (Option & { n: number; pct: number })[] }) {
  const max = Math.max(1, ...data.map((d) => d.n));
  return (
    <div className="card p-4">
      <p className="mb-3 text-sm font-bold text-ink">{title}</p>
      {data.map((d) => (
        <div key={d.key} className="mb-2.5">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="truncate font-semibold text-ink">{d.label}</span>
            <span className="shrink-0 text-muted">
              {d.n} · {d.pct} %
            </span>
          </div>
          <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-black/[0.06]">
            <div className="h-full rounded-full bg-violet-500 transition-all duration-500" style={{ width: `${(d.n / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function AvisClient({ rows }: { rows: FeedbackRow[] }) {
  const router = useRouter();
  const [onglet, setOnglet] = useState<'toutes' | 'suggestions'>('toutes');
  const [query, setQuery] = useState('');
  const [visible, setVisible] = useState(50);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void ensureRealtimeAuth();
    const ch = supabase
      .channel('avis-eleves')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'feedback_responses' }, () => router.refresh())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [router]);

  const n = rows.length;
  const s = useMemo(() => {
    const avg = n ? rows.reduce((t, r) => t + r.rating, 0) / n : 0;
    const liked = rows.filter((r) => r.liked).length;
    const launched = rows.filter((r) => r.skill_launched !== 'pas_encore').length;
    const withClient = rows.filter((r) => r.clients !== '0').length;
    const clientsMin = rows.reduce((t, r) => t + (CLIENTS_MIN[r.clients] ?? 0), 0);
    const revenueMin = rows.reduce((t, r) => t + (REVENUE_MIN[r.revenue] ?? 0), 0);
    const notes = Array.from({ length: 10 }, (_, i) => rows.filter((r) => r.rating === i + 1).length);
    // Recommandation façon NPS : 9-10 promoteurs, 1-6 détracteurs
    const promo = rows.filter((r) => r.rating >= 9).length;
    const detr = rows.filter((r) => r.rating <= 6).length;
    const pct = (x: number) => (n ? Math.round((x / n) * 100) : 0);
    return {
      avg,
      likedPct: pct(liked),
      liked,
      launchedPct: pct(launched),
      launched,
      withClientPct: pct(withClient),
      withClient,
      clientsMin,
      revenueMin,
      notes,
      nps: n ? pct(promo) - pct(detr) : 0,
      suggestions: rows.filter((r) => r.suggestion?.trim()).length,
      today: rows.filter((r) => Date.now() - new Date(r.created_at).getTime() < 86400_000).length,
    };
  }, [rows, n]);
  const maxNote = Math.max(1, ...s.notes);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (onglet === 'toutes' || !!r.suggestion?.trim()) &&
        (!q ||
          (r.full_name ?? '').toLowerCase().includes(q) ||
          (r.email ?? '').toLowerCase().includes(q) ||
          r.avis.toLowerCase().includes(q) ||
          (r.suggestion ?? '').toLowerCase().includes(q))
    );
  }, [rows, onglet, query]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/avis`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* presse-papiers indisponible */
    }
  }

  return (
    <>
      <h1 className="mb-1 flex items-center gap-2.5 text-xl font-bold text-ink">
        Avis élèves
        <span className="chip bg-black/[0.05] text-xs font-semibold text-muted">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-green-500" /> Temps réel
        </span>
      </h1>
      <p className="mb-3 text-sm text-muted">
        Réponses au questionnaire de satisfaction. La synthèse se met à jour toute seule à chaque nouvelle réponse.
      </p>
      <div className="mb-5 flex flex-wrap gap-2">
        <button onClick={copyLink} className="btn-primary">
          {copied ? 'Lien copié ✅' : 'Copier le lien à envoyer aux élèves'}
        </button>
        <a href="/avis" target="_blank" className="btn-outline">
          Voir le questionnaire
        </a>
      </div>

      {/* Chiffres clés */}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Réponses</p>
          <p className="mt-1 text-2xl font-bold text-ink">{fmt(n)}</p>
          <p className="text-xs text-muted">dont {s.today} ces dernières 24 h</p>
        </div>
        <div className="card p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Note moyenne</p>
          <p className="mt-1 text-2xl font-bold text-ink">
            {n ? s.avg.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) : '—'}
            <span className="text-base text-muted"> / 10</span>
          </p>
          <p className="text-xs text-muted">score de recommandation : {n ? (s.nps > 0 ? `+${s.nps}` : s.nps) : '—'}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Ont aimé</p>
          <p className="mt-1 text-2xl font-bold text-ink">{n ? `${s.likedPct} %` : '—'}</p>
          <p className="text-xs text-muted">
            {s.liked} oui · {n - s.liked} non
          </p>
        </div>
        <div className="card p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Déjà lancés</p>
          <p className="mt-1 text-2xl font-bold text-ink">{n ? `${s.launchedPct} %` : '—'}</p>
          <p className="text-xs text-muted">{s.launched} élève(s) dans une compétence</p>
        </div>
        <div className="card p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Ont eu un client</p>
          <p className="mt-1 text-2xl font-bold text-ink">{n ? `${s.withClientPct} %` : '—'}</p>
          <p className="text-xs text-muted">{s.withClient} élève(s) sur {n}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Clients cumulés</p>
          <p className="mt-1 text-2xl font-bold text-ink">{n ? `${fmt(s.clientsMin)}+` : '—'}</p>
          <p className="text-xs text-muted">au minimum, tous élèves confondus</p>
        </div>
        <div className="card col-span-2 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Chiffre d&apos;affaires cumulé des élèves</p>
          <p className="mt-1 text-2xl font-bold text-ink">{n ? `${fmt(s.revenueMin)}+ FCFA` : '—'}</p>
          <p className="text-xs text-muted">au minimum (bas de chaque tranche déclarée)</p>
        </div>
      </div>

      {/* Notes */}
      <div className="card mb-4 p-4">
        <p className="mb-3 text-sm font-bold text-ink">Répartition des notes</p>
        <div className="flex h-36 items-end gap-1.5 sm:gap-3">
          {s.notes.map((c, i) => (
            <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <span className="text-[11px] font-semibold text-muted">{c || ''}</span>
              <div
                className={`w-full rounded-t-md transition-all duration-500 ${i >= 8 ? 'bg-green-500' : i >= 6 ? 'bg-violet-400' : 'bg-red-400'}`}
                style={{ height: `${(c / maxNote) * 100}%`, minHeight: c ? 4 : 0 }}
              />
              <span className="text-xs font-bold text-ink">{i + 1}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Bars title="Compétence la plus appréciée" data={distribution(rows, 'skill_fav', SKILLS)} />
        <Bars title="Compétence dans laquelle ils se sont lancés" data={distribution(rows, 'skill_launched', LAUNCHED)} />
        <Bars title="Nombre de clients depuis le début" data={distribution(rows, 'clients', CLIENTS)} />
        <Bars title="Chiffre d'affaires depuis le début" data={distribution(rows, 'revenue', REVENUE)} />
      </div>

      {/* Réponses détaillées */}
      <div className="mb-3 flex flex-wrap gap-2">
        {(['toutes', 'suggestions'] as const).map((o) => (
          <button
            key={o}
            onClick={() => setOnglet(o)}
            className={`rounded-xl border px-3.5 py-2 text-sm font-semibold transition ${
              onglet === o ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:border-[#dcdcda]'
            }`}
          >
            {o === 'toutes' ? `Toutes les réponses (${n})` : `Suggestions (${s.suggestions})`}
          </button>
        ))}
      </div>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <input value={query} onChange={(e) => setQuery(e.target.value)} className="input sm:max-w-sm" placeholder="Rechercher un nom, un e-mail, un mot…" />
        <p className="text-xs text-muted sm:ml-auto">{fmt(list.length)} réponse(s)</p>
      </div>

      {list.length ? (
        <div className="card divide-y divide-line overflow-hidden">
          {list.slice(0, visible).map((r) => {
            const name = r.full_name || prettyName(r.email ?? '');
            return (
              <div key={r.user_id} className="flex gap-3 p-4">
                <Avatar initials={initials(name || 'M')} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <p className="font-semibold text-ink">{name}</p>
                    <p className="truncate text-xs text-muted">{r.email}</p>
                    <p className="ml-auto text-xs text-muted">{timeAgo(r.created_at)}</p>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <span className={`chip ${r.rating >= 9 ? 'bg-green-50 text-green-700' : r.rating >= 7 ? 'bg-violet-50 text-violet-700' : 'bg-red-50 text-red-700'}`}>
                      {r.rating}/10
                    </span>
                    <span className={`chip ${r.liked ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>{r.liked ? 'A aimé' : "N'a pas aimé"}</span>
                    <span className="chip bg-black/[0.05] text-muted">Préférée : {labelOf(SKILLS, r.skill_fav)}</span>
                    <span className="chip bg-black/[0.05] text-muted">Lancé : {labelOf(LAUNCHED, r.skill_launched)}</span>
                    <span className="chip bg-black/[0.05] text-muted">{labelOf(CLIENTS, r.clients)}</span>
                    <span className="chip bg-black/[0.05] text-muted">CA : {labelOf(REVENUE, r.revenue)}</span>
                  </div>
                  {onglet === 'toutes' && <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-ink">{r.avis}</p>}
                  {r.suggestion?.trim() && (
                    <p className="mt-2 whitespace-pre-line rounded-lg bg-violet-50 px-3 py-2 text-sm leading-relaxed text-ink">
                      <span className="font-bold text-violet-700">Suggestion : </span>
                      {r.suggestion}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card p-10 text-center text-sm text-muted">
          {n ? 'Aucune réponse ne correspond.' : 'Les réponses apparaîtront ici en direct dès que les élèves rempliront le questionnaire.'}
        </div>
      )}
      {list.length > visible && (
        <div className="mt-3 flex justify-center">
          <button onClick={() => setVisible((v) => v + 50)} className="btn-outline px-6">
            Voir plus ({fmt(list.length - visible)} restantes)
          </button>
        </div>
      )}
    </>
  );
}

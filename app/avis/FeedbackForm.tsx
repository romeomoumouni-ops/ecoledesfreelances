'use client';

// Questionnaire de satisfaction : une question par écran. Les questions à
// choix passent toutes seules à la suivante, les questions écrites ont un
// bouton « Suivant ». Tout est enregistré d'un coup à la fin.

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Logo from '@/components/Logo';
import { createClient } from '@/lib/supabase/client';
import { CLIENTS, LAUNCHED, REVENUE, SKILLS, type FeedbackAnswers, type Option } from '@/lib/feedback';

const supabase = createClient();

type Step =
  | { kind: 'text'; field: 'avis' | 'suggestion'; title: string; hint?: string; placeholder: string; optional?: boolean }
  | { kind: 'yesno'; field: 'liked'; title: string }
  | { kind: 'rating'; field: 'rating'; title: string; hint?: string }
  | { kind: 'choice'; field: 'skill_fav' | 'skill_launched' | 'clients' | 'revenue'; title: string; hint?: string; options: Option[] };

const STEPS: Step[] = [
  {
    kind: 'text',
    field: 'avis',
    title: 'Comment as-tu trouvé le programme ?',
    hint: 'Dis-le avec tes mots, en toute sincérité.',
    placeholder: 'Ce que tu en as pensé…',
  },
  { kind: 'yesno', field: 'liked', title: 'As-tu aimé le programme ?' },
  { kind: 'rating', field: 'rating', title: 'Quelle note donnes-tu au programme ?', hint: '1 = pas du tout satisfait(e), 10 = ravi(e)' },
  { kind: 'choice', field: 'skill_fav', title: 'Quelle compétence as-tu le plus appréciée ?', options: SKILLS },
  { kind: 'choice', field: 'skill_launched', title: 'Dans quelle compétence t’es-tu lancé(e) ?', options: LAUNCHED },
  { kind: 'choice', field: 'clients', title: 'Combien de clients as-tu eus depuis que tu as commencé ?', options: CLIENTS },
  { kind: 'choice', field: 'revenue', title: 'Combien as-tu déjà gagné grâce au freelance ?', hint: 'Ton chiffre d’affaires total depuis le début.', options: REVENUE },
  {
    kind: 'text',
    field: 'suggestion',
    title: 'As-tu une suggestion pour améliorer le programme ?',
    hint: 'Facultatif — mais chaque idée est lue.',
    placeholder: 'Ton idée, ce qui manque, ce qu’on pourrait faire mieux…',
    optional: true,
  },
];

const EMPTY: FeedbackAnswers = { avis: '', liked: null, rating: null, skill_fav: '', skill_launched: '', clients: '', revenue: '', suggestion: '' };

export default function FeedbackForm({
  userId,
  firstName,
  alreadyAnswered,
  preview,
}: {
  userId: string;
  firstName: string;
  alreadyAnswered: boolean;
  preview: boolean;
}) {
  // -1 = accueil, STEPS.length = merci
  const [step, setStep] = useState(alreadyAnswered && !preview ? STEPS.length : -1);
  const [a, setA] = useState<FeedbackAnswers>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
  }, []);

  const current = step >= 0 && step < STEPS.length ? STEPS[step] : null;
  const isLast = step === STEPS.length - 1;
  const progress = step < 0 ? 0 : Math.min(100, Math.round((step / STEPS.length) * 100));

  function next() {
    setErr('');
    if (isLast) void submit();
    else setStep((s) => s + 1);
  }

  function pick<K extends keyof FeedbackAnswers>(field: K, value: FeedbackAnswers[K]) {
    setA((prev) => ({ ...prev, [field]: value }));
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    advanceTimer.current = setTimeout(() => setStep((s) => s + 1), 280);
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    setErr('');
    if (preview) {
      setStep(STEPS.length);
      setBusy(false);
      return;
    }
    const { error } = await supabase.from('feedback_responses').insert({
      user_id: userId,
      avis: a.avis.trim(),
      liked: a.liked,
      rating: a.rating,
      skill_fav: a.skill_fav,
      skill_launched: a.skill_launched,
      clients: a.clients,
      revenue: a.revenue,
      suggestion: a.suggestion.trim() || null,
    });
    // 23505 = déjà répondu (double clic, deux onglets) : on considère que c'est bon
    if (error && error.code !== '23505') {
      setErr('Petit souci d’enregistrement, réessaie dans un instant.');
      setBusy(false);
      return;
    }
    setStep(STEPS.length);
    setBusy(false);
  }

  const textOk = current?.kind === 'text' && (current.optional || a[current.field].trim().length >= 2);

  return (
    <div className="flex min-h-[100dvh] flex-col bg-surface">
      <header className="mx-auto flex w-full max-w-xl items-center justify-between px-5 pt-5">
        <Logo compact />
        {current && (
          <span className="text-xs font-semibold text-muted">
            {step + 1} / {STEPS.length}
          </span>
        )}
      </header>
      {step >= 0 && step < STEPS.length && (
        <div className="mx-auto mt-4 h-1.5 w-full max-w-xl px-5">
          <div className="h-full w-full overflow-hidden rounded-full bg-black/[0.06]">
            <div className="h-full rounded-full bg-violet-500 transition-all duration-500" style={{ width: `${progress}%` }} />
          </div>
        </div>
      )}
      {preview && (
        <p className="mx-auto mt-3 w-full max-w-xl px-5 text-xs font-semibold text-orange-600">
          Aperçu administrateur : tes réponses ne sont pas enregistrées.
        </p>
      )}

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-5 py-8">
        {step < 0 && (
          <div key="intro" className="animate-[fadeUp_.35s_ease-out]">
            <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-violet-600">Ton avis compte</p>
            <h1 className="mt-2 text-[26px] font-bold leading-tight text-ink sm:text-3xl">
              {firstName ? `${firstName}, comment` : 'Comment'} s’est passée ton aventure avec nous ?
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-muted">
              {STEPS.length} petites questions, 2 minutes. Tes réponses nous aident à rendre le programme encore meilleur pour toi et
              les prochains élèves.
            </p>
            <button onClick={() => setStep(0)} className="btn-accent mt-7 w-full py-3.5 text-[15px] sm:w-auto sm:px-8">
              Commencer
            </button>
          </div>
        )}

        {current && (
          <div key={step} className="animate-[fadeUp_.35s_ease-out]">
            <h2 className="text-[22px] font-bold leading-snug text-ink sm:text-2xl">{current.title}</h2>
            {'hint' in current && current.hint && <p className="mt-1.5 text-sm text-muted">{current.hint}</p>}

            {current.kind === 'text' && (
              <>
                <textarea
                  autoFocus
                  value={a[current.field]}
                  onChange={(e) => setA((p) => ({ ...p, [current.field]: e.target.value }))}
                  rows={5}
                  maxLength={2000}
                  placeholder={current.placeholder}
                  className="input mt-5 w-full resize-none text-[16px] leading-relaxed"
                />
                <button onClick={next} disabled={!textOk || busy} className="btn-accent mt-4 w-full py-3.5 text-[15px] disabled:opacity-40 sm:w-auto sm:px-8">
                  {isLast ? (busy ? 'Envoi…' : a.suggestion.trim() ? 'Envoyer mes réponses' : 'Terminer sans suggestion') : 'Suivant'}
                </button>
              </>
            )}

            {current.kind === 'yesno' && (
              <div className="mt-6 grid grid-cols-2 gap-3">
                {[
                  { v: true, label: 'Oui', emoji: '👍' },
                  { v: false, label: 'Non', emoji: '👎' },
                ].map((o) => (
                  <button
                    key={o.label}
                    onClick={() => pick('liked', o.v)}
                    className={`rounded-2xl border-2 py-6 text-lg font-bold transition active:scale-[0.98] ${
                      a.liked === o.v ? 'border-violet-500 bg-violet-50 text-violet-700' : 'border-line bg-white text-ink hover:border-[#dcdcda]'
                    }`}
                  >
                    <span className="mb-1 block text-3xl">{o.emoji}</span>
                    {o.label}
                  </button>
                ))}
              </div>
            )}

            {current.kind === 'rating' && (
              <div className="mt-6 grid grid-cols-5 gap-2">
                {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                  <button
                    key={n}
                    onClick={() => pick('rating', n)}
                    className={`aspect-square rounded-xl border-2 text-lg font-bold transition active:scale-[0.96] ${
                      a.rating === n ? 'border-violet-500 bg-violet-500 text-white' : 'border-line bg-white text-ink hover:border-violet-300'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            )}

            {current.kind === 'choice' && (
              <div className="mt-6 flex flex-col gap-2.5">
                {current.options.map((o, i) => {
                  const on = a[current.field] === o.key;
                  return (
                    <button
                      key={o.key}
                      onClick={() => pick(current.field, o.key)}
                      className={`flex items-center gap-3 rounded-xl border-2 px-4 py-3.5 text-left text-[15px] font-semibold transition active:scale-[0.99] ${
                        on ? 'border-violet-500 bg-violet-50 text-violet-700' : 'border-line bg-white text-ink hover:border-[#dcdcda]'
                      }`}
                    >
                      <span
                        className={`grid h-6 w-6 shrink-0 place-items-center rounded-md border text-[11px] font-bold ${
                          on ? 'border-violet-500 bg-violet-500 text-white' : 'border-line text-muted'
                        }`}
                      >
                        {String.fromCharCode(65 + i)}
                      </span>
                      {o.label}
                    </button>
                  );
                })}
              </div>
            )}

            {err && <p className="mt-3 text-sm font-semibold text-red-600">{err}</p>}

            <button onClick={() => setStep((s) => s - 1)} className="mt-6 block text-sm font-semibold text-muted hover:text-ink">
              ← Retour
            </button>
          </div>
        )}

        {step >= STEPS.length && (
          <div key="merci" className="animate-[fadeUp_.35s_ease-out] text-center">
            <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-green-50 text-3xl">🙏</div>
            <h1 className="mt-4 text-2xl font-bold text-ink">Merci{firstName ? ` ${firstName}` : ''} !</h1>
            <p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-muted">
              {preview
                ? 'Fin de l’aperçu : c’est ce que verront les élèves (en aperçu, rien n’est enregistré).'
                : alreadyAnswered
                  ? 'Tu as déjà donné ton avis, il a bien été pris en compte.'
                  : 'Tes réponses ont bien été enregistrées. Elles vont nous aider à améliorer le programme.'}
            </p>
            <Link href={preview ? '/admin/avis' : '/tableau-de-bord'} className="btn-primary mt-7 px-8 py-3">
              {preview ? 'Voir les réponses' : 'Retour au programme'}
            </Link>
          </div>
        )}
      </main>
    </div>
  );
}

'use client';

import { useState } from 'react';
import Link from 'next/link';
import { IconChevronDown, IconChat } from '@/components/Icons';
import { useFormationOnly } from '@/components/SpaceContext';

// Questions qui ne concernent que le programme AVEC accompagnement.
const ACCOMPAGNEMENT = [
  'Le programme est-il complet dès le départ ?',
  'À quoi sert le suivi hebdomadaire ?',
  'Comment participer aux sessions live ?',
  'Comment contacter un coach ?',
];

// Questions propres à l'espace « formation seule ».
const faqsFormation = [
  {
    q: 'Que contient ma formation ?',
    a: 'Votre accès couvre tous les cours en vidéo, votre tableau de bord, l’Objectif, le Super Coach Roméo, AI Post Maker et les opportunités de missions. Vous avancez à votre rythme.',
  },
  {
    q: 'À quoi sert le Super Coach Roméo ?',
    a: "C'est une IA entraînée sur les méthodes de Roméo : posez-lui vos questions sur les cours, la prospection ou votre objectif, elle répond tout de suite, 24h/24. Vous avez 15 questions gratuites.",
  },
  {
    q: 'Où trouver des missions ?',
    a: "L'onglet « Opportunités de missions hors plateforme » rassemble chaque jour des missions freelance ouvertes sur d'autres sites, triées par métier.",
  },
];

const faqsAll = [
  {
    q: 'Comment accéder à mes cours ?',
    a: 'Rendez-vous dans « Mes cours à suivre » depuis le menu. Cliquez sur un cours pour ouvrir ses chapitres : la vidéo reprend automatiquement là où vous vous étiez arrêté.',
  },
  {
    q: "Comment fonctionne l'Objectif (score sur 100) ?",
    a: "L'onglet « Objectif » liste les tâches de votre parcours. Cochez honnêtement chaque tâche accomplie : vos points s'ajoutent et votre progression apparaît sur le tableau de bord.",
  },
  {
    q: 'Le programme est-il complet dès le départ ?',
    a: "Votre accès couvre l'intégralité du programme. De nouvelles leçons s'ajoutent en continu : vous progressez à votre rythme, sans rien racheter.",
  },
  {
    q: 'À quoi sert le suivi hebdomadaire ?',
    a: "L'onglet « Suivi hebdomadaire » est votre fil direct avec l'équipe : écrivez-y où vous en êtes dans le programme, une question importante ou une préoccupation. Un chargé de suivi vous répond directement si votre message est pertinent et cohérent — comptez un délai de réponse de 3 à 5 jours maximum.",
  },
  {
    q: 'Comment participer aux sessions live ?',
    a: "L'onglet « Live » affiche les coachings de groupe programmés. Le bouton « Rejoindre le live » apparaît quand le lien de la session est disponible.",
  },
  {
    q: 'Comment contacter un coach ?',
    a: 'Utilisez le bouton « Contacter les coachs » ci-dessous : choisissez Coach Christian, Coach Tobby, Coach Mohamed ou Mariane, et envoyez votre message. La réponse arrive au même endroit.',
  },
];

export default function AidePage() {
  const [open, setOpen] = useState<number | null>(0);
  // Espace « formation seule » : ni suivi, ni lives, ni coachs.
  const formationOnly = useFormationOnly();
  const faqs = formationOnly
    ? [...faqsAll.filter((f) => !ACCOMPAGNEMENT.includes(f.q)), ...faqsFormation]
    : faqsAll;

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-8 pt-4 text-center">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Comment pouvons-nous vous aider ?</h1>
        <p className="mt-2 text-muted">Les réponses aux questions les plus fréquentes.</p>
      </div>

      <div className="card divide-y divide-line overflow-hidden">
        {faqs.map((f, i) => (
          <div key={f.q}>
            <button
              onClick={() => setOpen(open === i ? null : i)}
              className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
            >
              <span className="font-semibold text-ink">{f.q}</span>
              <span className={`shrink-0 text-muted transition-transform ${open === i ? 'rotate-180' : ''}`}>
                <IconChevronDown />
              </span>
            </button>
            {open === i && <div className="px-5 pb-4 text-sm leading-relaxed text-muted">{f.a}</div>}
          </div>
        ))}
      </div>

      {!formationOnly && (
      <div className="card mt-6 flex flex-col items-center gap-4 p-6 text-center sm:flex-row sm:text-left">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-black/[0.04] text-ink">
          <IconChat width={22} height={22} />
        </span>
        <div className="flex-1">
          <p className="font-bold text-ink">Vous ne trouvez pas votre réponse ?</p>
          <p className="text-sm text-muted">Écrivez directement à un coach, il vous répondra.</p>
        </div>
        <Link href="/contact" className="btn-primary">
          Contacter les coachs
        </Link>
      </div>
      )}
    </div>
  );
}

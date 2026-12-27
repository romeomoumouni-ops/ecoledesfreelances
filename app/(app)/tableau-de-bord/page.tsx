export const dynamic = 'force-dynamic';

import Link from 'next/link';
import { PageHeader, StatCard, CourseCard, EmptyState } from '@/components/UI';
import { getCourses, getLiveSessions } from '@/lib/db';
import { getCurrentProfile, getMyTaskKeys, getMySpace, isFormationPreview } from '@/lib/user';
import { scoreFromKeys, OBJECTIVE_TARGET } from '@/lib/tasks';
import { IconBook, IconLive, IconTarget, IconArrowRight } from '@/components/Icons';
import IntroVideo from '@/components/IntroVideo';
import GiftSeat, { type GiftStatus } from '@/components/GiftSeat';
import { createClient } from '@/lib/supabase/server';

export default async function DashboardPage({ searchParams }: { searchParams?: { apercu?: string } }) {
  const [profile, courses, lives, taskKeys, { data: giftRaw }, space] = await Promise.all([
    getCurrentProfile(),
    getCourses(),
    getLiveSessions(),
    getMyTaskKeys(),
    createClient().rpc('my_gift_status'),
    getMySpace(),
  ]);
  // Espace « formation seule » : ni lives, ni place offerte, ni vidéo de
  // présentation de l'accompagnement.
  // (ou aperçu admin de cet espace)
  const formationOnly = space === 'formation' || isFormationPreview();

  const firstName = (profile?.full_name || 'Membre').split(' ')[0];
  const score = scoreFromKeys(taskKeys);
  const percent = Math.min(100, Math.round((score / OBJECTIVE_TARGET) * 100));
  const scoreLabel = score % 1 === 0 ? String(score) : score.toFixed(1);

  // Bonus « paiement en une fois » : place à offrir (null = pas éligible)
  let gift = (giftRaw ?? { eligible: false, used: false, invitee_email: null, used_at: null }) as GiftStatus;
  // Aperçu admin : ?apercu=place montre la carte telle qu'un élève « une fois » la voit
  // (le don réel reste refusé par la base pour un compte non éligible).
  if (profile?.is_admin && searchParams?.apercu === 'place') gift = { eligible: true, used: false, invitee_email: null, used_at: null };
  if (profile?.is_admin && searchParams?.apercu === 'place-attente') gift = { eligible: true, used: true, invitee_email: 'exemple@gmail.com', used_at: new Date().toISOString(), invitee_registered: false };
  if (profile?.is_admin && searchParams?.apercu === 'place-donnee') gift = { eligible: true, used: true, invitee_email: 'exemple@gmail.com', used_at: new Date().toISOString() };

  return (
    <>
      <PageHeader
        title={`Bonjour, ${firstName} 👋`}
        subtitle={formationOnly ? 'Voici un aperçu de ta formation.' : 'Voici un aperçu de ton programme.'}
      />

      {/* Bonus « paiement en une fois » : place à offrir — tout en haut, bien visible */}
      {!formationOnly && (
        <GiftSeat key={searchParams?.apercu ?? ''} initial={gift} apercu={searchParams?.apercu === 'place-donnee'} />
      )}

      {/* Statistiques réelles */}
      <div className={`grid grid-cols-2 gap-3 sm:gap-4 ${formationOnly ? '' : 'lg:grid-cols-3'}`}>
        <StatCard label={formationOnly ? 'Cours de la formation' : 'Cours du programme'} value={String(courses.length)} Icon={IconBook} note={formationOnly ? 'Cours disponibles dans ta formation.' : 'Cours disponibles dans ton programme.'} />
        {!formationOnly && (
          <StatCard label="Sessions live" value={String(lives.length)} Icon={IconLive} note="Coachings de groupe programmés." />
        )}
        <StatCard label="Objectif" value={`${percent}%`} Icon={IconTarget} note="Ta progression vers l'objectif (score sur 100)." />
      </div>

      {/* Vidéo de présentation de la plateforme (elle présente l'accompagnement) */}
      {!formationOnly && (
        <div className="mt-6">
          <IntroVideo />
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        {/* Colonne principale */}
        <div className="space-y-6 lg:col-span-2">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-bold text-ink">Mes cours à suivre</h2>
              {courses.length > 0 && (
                <Link href="/mes-formations" className="text-sm font-semibold text-ink hover:underline">
                  Tout voir
                </Link>
              )}
            </div>
            {courses.length ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {courses.slice(0, 4).map((c) => (
                  <CourseCard key={c.id} course={c} />
                ))}
              </div>
            ) : (
              <EmptyState
                Icon={IconBook}
                title="Aucun cours pour l'instant"
                text={formationOnly ? "Les cours de ta formation apparaîtront ici dès qu'ils seront publiés." : "Les cours de ton programme apparaîtront ici dès qu'ils seront publiés."}
              />
            )}
          </div>
        </div>

        {/* Colonne latérale */}
        <div className="space-y-6">
          {/* La route vers ton objectif */}
          <div className="card p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-bold text-ink">La route vers ton objectif</h3>
              <Link href="/objectif" className="text-sm font-semibold text-ink hover:underline">
                Ouvrir
              </Link>
            </div>

            <div className="flex items-end justify-between">
              <p className="text-3xl font-bold tracking-tight text-ink">
                {scoreLabel}
                <span className="text-base font-semibold text-muted"> / {OBJECTIVE_TARGET}</span>
              </p>
              <span className="text-xl font-bold text-ink">{percent}%</span>
            </div>
            <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-black/[0.07]">
              <div className="h-full rounded-full bg-ink transition-all duration-300" style={{ width: `${percent}%` }} />
            </div>

            <Link href="/objectif" className="btn-primary mt-4 w-full">
              Accomplir mes tâches
              <IconArrowRight width={18} height={18} />
            </Link>

            <p className="mt-3 text-center text-xs leading-relaxed text-muted">
              Accomplis tes tâches pour augmenter tes points. Sois honnête.
            </p>
          </div>
        </div>
      </div>
    </>
  );
}

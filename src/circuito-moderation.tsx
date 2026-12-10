import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { api, errorMessage, type ModerationProfileRef, type ModerationReport, type Profile, type ReportAction, type ReviewReport } from './circuito-api';
import { t } from './circuito-language';
import { NetworkState, Panel, useResource } from './circuito-ui';
import { PhotoGallery } from './gallery';
import { ReviewPhoto } from './photos';
import { Button, Chip, Empty, ErrorText, Sheet, styles as ui } from './ui';

export function PublicationStatus({ profile }: { profile: Profile }) {
  if (!profile.owned || (!profile.review_ticket && !profile.review_rejected)) return null;
  return <Panel>
    <Text style={ui.label}>{profile.review_ticket ? t('Em análise') : t('Ajustes necessários')}</Text>
    <Text style={ui.small}>{profile.review_ticket
      ? t('A moderação analisa o conteúdo e as fotos antes de publicar.')
      : t('Edite o cadastro para enviar o conteúdo para uma nova análise.')}</Text>
  </Panel>;
}

export function AccountSafety({ changed }: { changed: () => void }) {
  const staff = useResource(api.isModerator);
  const [section, setSection] = useState<'blocks' | 'moderation'>();
  return <>
    <Button variant="secondary" onPress={() => setSection('blocks')}>{t('Perfis bloqueados')}</Button>
    {staff.value && <Button variant="secondary" onPress={() => setSection('moderation')}>{t('Moderação')}</Button>}
    {section === 'blocks' && <BlockedProfiles close={() => setSection(undefined)} changed={changed} />}
    {section === 'moderation' && <ModerationCenter close={() => setSection(undefined)} changed={changed} />}
  </>;
}

function BlockedProfiles({ close, changed }: { close: () => void; changed: () => void }) {
  const blocks = useResource(api.blockedProfiles);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState('');
  async function unblock(id: string) {
    if (busy) return;
    setBusy(id);
    setError('');
    try {
      await api.unblockProfile(id);
      changed();
      blocks.reload();
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(undefined); }
  }

  return <Sheet title={t('Perfis bloqueados')} onClose={close}>
    <NetworkState loading={blocks.loading} error={blocks.error} retry={blocks.reload} />
    <ErrorText>{error}</ErrorText>
    {blocks.value?.length === 0 && <Empty title={t('Nenhum perfil bloqueado')} body={t('Você pode bloquear um perfil na aba Avaliações.')} />}
    {!!blocks.value?.length && <Text style={ui.small}>{t('Desbloquear uma conta restaura todos os seus perfis.')}</Text>}
    {blocks.value?.map(profile => <Panel key={profile.id}>
      <Text style={ui.label}>{profile.name}</Text>
      <Button variant="secondary" busy={busy === profile.id} disabled={!!busy}
        onPress={() => void unblock(profile.id)}>{t('Desbloquear conta')}</Button>
    </Panel>)}
  </Sheet>;
}

type ModerationSelection = { profile: ModerationProfileRef; report?: ModerationReport };

function ModerationCenter({ close, changed }: { close: () => void; changed: () => void }) {
  const queue = useResource(api.moderationQueue);
  const [tab, setTab] = useState<'profiles' | 'reports' | 'reviewReports'>('reports');
  const [selected, setSelected] = useState<ModerationSelection>();
  const [selectedReview, setSelectedReview] = useState<ReviewReport>();
  const reviewReports = useResource(api.reviewReports, 0, tab === 'reviewReports');
  function decided() {
    setSelected(undefined);
    changed();
    queue.reload();
  }
  return <Sheet title={t('Moderação')} onClose={close}>
    {selectedReview ? <ReviewReportDetail key={selectedReview.kind + selectedReview.id} report={selectedReview} back={() => setSelectedReview(undefined)}
      decided={() => {
        setSelectedReview(undefined);
        changed();
        reviewReports.reload();
      }} /> : selected ? <ModerationDetail key={selected.profile.id + (selected.report?.id ?? '')} selection={selected}
      back={() => setSelected(undefined)} decided={decided} /> : <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Chip label={t('Denúncias')} selected={tab === 'reports'} onPress={() => setTab('reports')} />
        <Chip label={t('Avaliações denunciadas')} selected={tab === 'reviewReports'} onPress={() => setTab('reviewReports')} />
        <Chip label={t('Publicações em análise')} selected={tab === 'profiles'} onPress={() => setTab('profiles')} />
      </View>
      {tab === 'reviewReports' ? <>
        <NetworkState {...reviewReports} retry={reviewReports.reload} />
        {reviewReports.value?.length === 0 && <Text style={ui.body}>{t('Nenhuma avaliação denunciada.')}</Text>}
        {reviewReports.value?.map(report => <Panel key={report.kind + report.id}>
          <Text style={ui.small}>{t(report.kind === 'market' ? 'Feira' : 'Expositor')}</Text>
          <Text style={ui.label}>{report.name}</Text>
          <Text style={ui.body}>{report.reason}</Text>
          <Button variant="secondary" onPress={() => setSelectedReview(report)}>{t('Revisar denúncia')}</Button>
        </Panel>)}
      </> : <>
        <NetworkState {...queue} retry={queue.reload} />
        {queue.value?.[tab].length === 0 && <Empty title={t('Nenhuma pendência')} body={t('Denúncias e correções de perfis moderados aparecerão aqui.')} />}
      </>}
      {tab === 'profiles' && queue.value?.profiles.map(profile => <Panel key={profile.id}>
        <Text style={ui.label}>{profile.name}</Text>
        <Button variant="secondary" onPress={() => setSelected({ profile })}>{t('Revisar perfil')}</Button>
      </Panel>)}
      {tab === 'reports' && queue.value?.reports.map(report => <Panel key={report.id}>
        <Text style={ui.label}>{report.profile.name}</Text>
        <Text style={ui.body}>{report.reason}</Text>
        <Button variant="secondary" onPress={() => setSelected({ profile: report.profile, report })}>{t('Revisar denúncia')}</Button>
      </Panel>)}
    </>}
  </Sheet>;
}

function ReviewReportDetail({ report, back, decided }: { report: ReviewReport; back: () => void; decided: () => void }) {
  const load = useCallback((signal: AbortSignal) => api.reviewReport(report.kind, report.id, signal), [report.kind, report.id]);
  const review = useResource(load);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function resolve(action: 'remove' | 'dismiss') {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await api.resolveReviewReport(report.kind, report.id, action); decided(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  return <>
    <Button variant="secondary" disabled={busy} onPress={back}>{t('Voltar')}</Button>
    <NetworkState {...review} retry={review.reload} />
    <ErrorText>{error}</ErrorText>
    {review.value && <Panel>
      <Text style={ui.small}>{t(report.kind === 'market' ? 'Feira' : 'Expositor')}</Text>
      <Text style={ui.sectionTitle}>{report.name}</Text>
      <Text style={ui.label}>{review.value.stars} {t('de 5')}</Text>
      {!!review.value.comment && <Text style={ui.body}>{review.value.comment}</Text>}
      {!!review.value.photo && <ReviewPhoto photo={review.value.photo} />}
      <Text style={ui.label}>{t('Motivo da denúncia')}</Text>
      <Text style={ui.body}>{report.reason}</Text>
      {confirming ? <>
        <Text style={ui.body}>{t('O comentário e a foto serão removidos. A nota em estrelas será preservada.')}</Text>
        <Button variant="danger" busy={busy} onPress={() => void resolve('remove')}>{t('Confirmar ação')}</Button>
        <Button variant="secondary" disabled={busy} onPress={() => setConfirming(false)}>{t('Cancelar')}</Button>
      </> : <>
        <Button variant="secondary" busy={busy} onPress={() => void resolve('dismiss')}>{t('Arquivar denúncia')}</Button>
        <Button variant="danger" disabled={busy} onPress={() => setConfirming(true)}>{t('Remover conteúdo da avaliação')}</Button>
      </>}
    </Panel>}
  </>;
}

function ModerationDetail({ selection, back, decided }: {
  selection: ModerationSelection; back: () => void; decided: () => void;
}) {
  const content = useResource(useCallback((signal: AbortSignal) => api.moderationProfile(selection.profile, signal), [selection.profile]));
  const [gallery, setGallery] = useState(false);
  const [confirmation, setConfirmation] = useState<'remove' | 'suspend'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const profile = content.value;
  const photos = profile ? Array.from(new Set([
    ...(profile.avatar ? [profile.avatar] : []), ...(profile.hero_photos ?? []), ...(profile.photos ?? []),
  ])) : [];

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await action(); decided(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  function resolve(action: ReportAction) {
    const report = selection.report;
    if (report) void run(() => api.resolveReport(report.id, action));
  }

  return <>
    <Button variant="secondary" disabled={busy} onPress={back}>{t('Voltar')}</Button>
    <NetworkState loading={content.loading} error={content.error} retry={content.reload} />
    <ErrorText>{error}</ErrorText>
    {profile && <Panel>
      <Text style={ui.sectionTitle}>{profile.name}</Text>
      {[profile.owner_name, profile.description, profile.address, profile.instagram ? '@' + profile.instagram : '',
        ...(profile.product_descriptions ?? [])].filter(Boolean).map((text, index) =>
        <Text key={index} style={ui.body}>{text}</Text>)}
      {!!photos.length && <Button variant="secondary" onPress={() => setGallery(true)}>{t('Ver fotos do perfil ({0})', photos.length)}</Button>}
      {gallery && <PhotoGallery photos={photos} initialIndex={0} close={() => setGallery(false)} />}
      {selection.report ? <>
        <Text style={ui.label}>{t('Motivo da denúncia')}</Text>
        <Text style={ui.body}>{selection.report.reason}</Text>
        {confirmation ? <>
          <Text style={ui.body}>{confirmation === 'suspend'
            ? t('A conta perderá o acesso para participar e seus perfis sairão da busca.')
            : t('O perfil sairá da busca e deverá passar por nova análise para voltar.')}</Text>
          <Button variant="danger" busy={busy}
            onPress={() => resolve(confirmation)}>{t('Confirmar ação')}</Button>
          <Button variant="secondary" disabled={busy} onPress={() => setConfirmation(undefined)}>{t('Cancelar')}</Button>
        </> : <>
          <Button variant="secondary" disabled={busy} onPress={() => resolve('dismiss')}>{t('Arquivar denúncia')}</Button>
          <Button variant="danger" disabled={busy} onPress={() => setConfirmation('remove')}>{t('Retirar publicação')}</Button>
          <Button variant="danger" disabled={busy} onPress={() => setConfirmation('suspend')}>{t('Suspender conta')}</Button>
        </>}
      </> : profile.ticket ? <>
        <Button busy={busy} onPress={() => void run(() => api.reviewProfile(profile, true))}>{t('Aprovar publicação')}</Button>
        <Button variant="danger" disabled={busy}
          onPress={() => void run(() => api.reviewProfile(profile, false))}>{t('Solicitar ajustes')}</Button>
      </> : <Text style={ui.body}>{t('Esta publicação já foi analisada.')}</Text>}
    </Panel>}
  </>;
}

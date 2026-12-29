import { useAppStore } from '../store/useAppStore';
import { clearApiCache } from '../services/movieService';
import { GlassModal } from './ui/GlassModal';
import { RefreshCw } from 'lucide-react';
import { useTVMode, setTVPreference } from '../hooks/useTVMode';
import { BlockerInstall } from './BlockerInstall';

export function SettingsModal() {
  const { settingsModal, closeSettings, addToast } = useAppStore();
  const { preference, isTV } = useTVMode();
  return <GlassModal isOpen={settingsModal.isOpen} onClose={closeSettings} title="Preferências" ariaLabel="Preferências" size="sm">
    <fieldset className="display-preferences"><legend>Modo de exibição</legend><div data-tv-row="display-preferences">{([{ value: 'auto', label: 'Automático' }, { value: 'tv', label: 'TV' }, { value: 'standard', label: 'Padrão' }] as const).map(option => <button key={option.value} className="glass-button" aria-pressed={preference === option.value} onClick={() => setTVPreference(option.value)}>{option.label}</button>)}</div><p>{isTV ? 'Modo TV ativo. Use as setas e OK. Na busca, OK abre o teclado da TV; cima/baixo sai do campo.' : 'Ative TV para usar o controle remoto. Automático identifica TVs pelo navegador.'}</p></fieldset>
    <BlockerInstall />
    <div className="mt-5 pt-5 border-t border-white/10 flex flex-col gap-3">
      <p className="text-sm text-white/70 leading-relaxed m-0">Atualize as informações salvas do catálogo. Sua lista e seu histórico serão preservados.</p>
      <div>
        <button type="button" className="glass-button" onClick={() => { clearApiCache(); addToast('Catálogo atualizado com sucesso.', 'success'); }}><RefreshCw size={16} aria-hidden="true" /> Atualizar catálogo</button>
      </div>
    </div>
  </GlassModal>;
}

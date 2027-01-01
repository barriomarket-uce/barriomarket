'use client';

import { useObservable } from '../state/use-observable';
import { Icon } from '../ui/icon';
import switches from '../ui/switch.module.css';
import { useMerchant } from './merchant';
import styles from './sound-switch.module.css';

const PROBLEMS = {
  'waiting-gesture': 'El navegador no deja sonar la alerta hasta que hagas clic en esta página.',
  unsupported: 'Este navegador no puede reproducir la alerta sonora.',
};

export function SoundSwitch() {
  const { chime } = useMerchant();
  const { isOn, problem } = useObservable(chime);
  return (
    <div className={styles.sound}>
      <button type="button" role="switch" aria-checked={isOn} className={switches.switch} onClick={() => chime.turn(!isOn)}>
        <Icon name="bell" size={18} />
        Alerta sonora
        <span className={switches.track} aria-hidden="true" />
      </button>
      {isOn && problem && (
        <p className={styles.problem} role="status">
          {PROBLEMS[problem]}
        </p>
      )}
    </div>
  );
}

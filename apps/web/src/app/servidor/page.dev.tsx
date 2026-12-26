'use client';

import { type FormEvent, useState } from 'react';
import { setDevServerUrl } from '../../config/server-url';
import { Button } from '../../ui/button';
import { MessageScreen } from '../../ui/message-screen';
import { TextField } from '../../ui/text-field';

/** Development only: where "next dev" finds Kong. The extension dev.tsx keeps it out of the build. */
export default function ServerPage() {
  const [address, setAddress] = useState('http://localhost:8088');
  const valid = address === '' || /^https?:\/\/[^/]/.test(address);
  function submit(event: FormEvent) {
    event.preventDefault();
    setDevServerUrl(address);
    window.location.assign('/');
  }
  return (
    <MessageScreen icon="search" title="Servidor" text="Solo para desarrollo. Vacío: la dirección de esta página.">
      <form onSubmit={submit}>
        <TextField label="Dirección de Kong" value={address} onValue={setAddress} />
        <br />
        <Button type="submit" wide disabled={!valid}>
          Guardar
        </Button>
      </form>
    </MessageScreen>
  );
}

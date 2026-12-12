'use client';

import { useState } from 'react';

export default function Page() {
  const [visible, setVisible] = useState(false);
  return <>
    <button type="button" onClick={() => setVisible(true)}>Show summary</button>
    {visible && <p>Summary available.</p>}
  </>;
}

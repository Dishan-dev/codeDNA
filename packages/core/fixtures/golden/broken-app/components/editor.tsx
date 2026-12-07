'use client';

interface EditorProps {
  onSave: (text: string) => void;
}

export function Editor(props: EditorProps) {
  return <button onClick={() => props.onSave('draft')}>Save draft</button>;
}

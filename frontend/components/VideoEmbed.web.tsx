import React from 'react';

interface Props {
  uri: string;
  title: string;
  onError: () => void;
}

export default function VideoEmbed({ uri, title, onError }: Props) {
  return React.createElement('iframe', {
    src: uri,
    title,
    allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share',
    allowFullScreen: true,
    referrerPolicy: 'strict-origin-when-cross-origin',
    onError,
    style: { width: '100%', height: 390, border: 0, borderRadius: 12, backgroundColor: '#111' },
  });
}

import React from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { COLORS } from '../constants/Colors';

interface Props {
  uri: string;
  title: string;
  onError: () => void;
}

export default function VideoEmbed({ uri, onError }: Props) {
  const isYouTube = uri.startsWith('https://www.youtube.com/embed/');

  return (
    <WebView
      source={{
        uri,
        ...(isYouTube
          // YouTube rejects native WebView embeds that arrive without an HTTP referrer.
          ? { headers: { Referer: 'https://github.com/indyacourtney-dev/BiteWise/' } }
          : {}),
      }}
      style={styles.player}
      javaScriptEnabled
      domStorageEnabled
      allowsInlineMediaPlayback
      allowsFullscreenVideo
      mediaPlaybackRequiresUserAction
      originWhitelist={['https://www.youtube.com', 'https://www.tiktok.com']}
      onError={onError}
      onHttpError={event => {
        if (event.nativeEvent.statusCode >= 400) onError();
      }}
      startInLoadingState
      renderLoading={() => (
        <View style={styles.loading}>
          <ActivityIndicator color={COLORS.darkNavy} />
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  player: { width: '100%', height: 390, borderRadius: 12, backgroundColor: '#111' },
  loading: { width: '100%', height: 390, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F6F4F0' },
});

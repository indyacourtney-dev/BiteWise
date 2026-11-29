import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { COLORS } from '../constants/Colors';

interface Props {
  uri: string;
  title: string;
  onError: () => void;
}

export default function VideoEmbed(_props: Props) {
  return (
    <View style={styles.fallback}>
      <Text style={styles.text}>Open this video on its original platform to watch it.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: { minHeight: 220, alignItems: 'center', justifyContent: 'center', padding: 22, borderRadius: 12, backgroundColor: '#F6F4F0' },
  text: { color: COLORS.textMuted, fontSize: 14, lineHeight: 20, textAlign: 'center' },
});

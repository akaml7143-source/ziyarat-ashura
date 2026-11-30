import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';

class DefaultFirebaseOptions {
  static FirebaseOptions get currentPlatform {
    if (defaultTargetPlatform == TargetPlatform.android) {
      return android;
    }
    throw UnsupportedError(
      'Firebase configuration is currently provided for Android only.',
    );
  }

  static const FirebaseOptions android = FirebaseOptions(
    apiKey: 'AIzaSyBbWeJi7M6gM9uX8bYQODtQZUWHxC9EgwA',
    appId: '1:6624938673:android:d7f44520373fef1fe77090',
    messagingSenderId: '6624938673',
    projectId: 'ziyarat-ashura-796c7-f1300',
    storageBucket: 'ziyarat-ashura-796c7-f1300.firebasestorage.app',
  );
}

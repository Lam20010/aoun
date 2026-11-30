Pod::Spec.new do |s|
  s.name = 'AounCallAudio'
  s.version = '1.0.0'
  s.summary = 'Duplex microphone and speaker for Aoun voice calls'
  s.license = 'MIT'
  s.author = 'Aoun'
  s.homepage = 'https://github.com/Lam20010/aoun'
  s.source = { :git => 'https://github.com/Lam20010/aoun.git' }
  s.platforms = { :ios => '16.4' }
  s.static_framework = true
  s.swift_version = '5.9'
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end

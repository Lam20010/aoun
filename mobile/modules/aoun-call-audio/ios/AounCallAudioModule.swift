import AVFoundation
import Speech
import ExpoModulesCore

// The same AVAudioSession owns capture and playback for the whole conversation.
public final class AounCallAudioModule: Module {
  private let prompts = LocalPromptPlayer()
  private let listener = ForegroundSpeech()
  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var playbackFormat: AVAudioFormat?
  private var playbackRevision = 0
  private var scheduled = 0
  private var owner: String?

  // The simulator routes its speaker back into the Mac microphone without device echo cancellation.
  #if targetEnvironment(simulator)
  private let echoLock = NSLock()
  private var echoUntil: TimeInterval = 0
  private func gateSimulatorEcho(until time: TimeInterval) {
    echoLock.lock()
    echoUntil = time
    echoLock.unlock()
  }
  private func isSimulatorEcho() -> Bool {
    echoLock.lock()
    defer { echoLock.unlock() }
    return ProcessInfo.processInfo.systemUptime < echoUntil
  }
  #endif

  public func definition() -> ModuleDefinition {
    Name("AounCallAudio")
    Events("samples", "playing", "interrupted", "command", "recognizerEnded")
    AsyncFunction("speechPermission") { () -> String in
      switch SFSpeechRecognizer.authorizationStatus() {
      case .authorized: return "authorized"
      case .denied, .restricted: return "denied"
      default: return "undetermined"
      }
    }
    AsyncFunction("listen") { (id: String, language: String, promise: Promise) in
      self.listener.start(id, language, ready: { promise.resolve($0) }, heard: {
        self.sendEvent("command", ["id": id, "text": $0])
      }, failed: { self.sendEvent("recognizerEnded", ["id": id]) })
    }.runOnQueue(.main)
    AsyncFunction("playPrompt") { (uri: String, promise: Promise) in
      self.prompts.play(uri, promise)
    }.runOnQueue(.main)
    AsyncFunction("stopPrompt") { self.prompts.stop() }.runOnQueue(.main)
    AsyncFunction("prepareSpeechOutput") {
      let session = AVAudioSession.sharedInstance()
      // Keep capture running during a readout. A typed request may have no capture session.
      if self.engine == nil && self.listener.owner == nil {
        try session.setCategory(.playback, mode: .spokenAudio)
      }
      try session.setActive(true)
      if session.category == .playAndRecord && session.currentRoute.outputs.contains(where: { $0.portType == .builtInReceiver }) {
        try session.overrideOutputAudioPort(.speaker)
      }
    }.runOnQueue(.main)
    AsyncFunction("pauseListener") { (id: String, paused: Bool) in
      if self.listener.owner == id { self.listener.pause(paused) }
    }.runOnQueue(.main)
    AsyncFunction("stopListener") { (id: String) in
      if self.listener.owner == id { self.listener.stop() }
    }.runOnQueue(.main)
    AsyncFunction("start") { (id: String, inputRate: Double, outputRate: Double) in
      self.listener.stop()
      self.stop()
      do { try self.start(id, inputRate, outputRate) }
      catch { self.stop(); throw error }
    }.runOnQueue(.main)
    AsyncFunction("play") { (id: String, data: String) in
      if id == self.owner { self.play(data) }
    }.runOnQueue(.main)
    AsyncFunction("interrupt") { (id: String) in
      if id == self.owner { self.interrupt() }
    }.runOnQueue(.main)
    AsyncFunction("stop") { (id: String) in
      if id == self.owner { self.stop() }
    }.runOnQueue(.main)
    OnAppEntersBackground { self.prompts.stop(); self.listener.stop(); self.endInterrupted() }
    OnDestroy { self.prompts.stop(); self.listener.stop(); self.stop() }
  }

  private func start(_ id: String, _ rate: Double, _ outRate: Double) throws {
    owner = id
    let session = AVAudioSession.sharedInstance()
    let engine = AVAudioEngine()
    self.engine = engine
    #if targetEnvironment(simulator)
    // Core Audio supplies the Mac input directly; VoiceProcessingIO is device-only here.
    let mode: AVAudioSession.Mode = .default
    #else
    let mode: AVAudioSession.Mode = .voiceChat
    #endif
    try session.setCategory(.playAndRecord, mode: mode, options: [.defaultToSpeaker, .allowBluetoothHFP])
    try session.setActive(true)
    let input = engine.inputNode
    #if !targetEnvironment(simulator)
    try input.setVoiceProcessingEnabled(true)
    #endif
    let source = input.outputFormat(forBus: 0)
    guard source.sampleRate > 0, source.channelCount > 0,
          let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: rate, channels: 1, interleaved: false),
          let converter = AVAudioConverter(from: source, to: target),
          let output = AVAudioFormat(standardFormatWithSampleRate: outRate, channels: 1) else {
      throw NSError(domain: "AounCallAudio", code: 1, userInfo: [NSLocalizedDescriptionKey: "No usable microphone or speaker format"])
    }
    let player = AVAudioPlayerNode()
    self.player = player
    playbackFormat = output
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: output)
    input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(source.sampleRate * 0.08), format: source) { [weak self] buffer, _ in
      let capacity = AVAudioFrameCount(ceil(Double(buffer.frameLength) * rate / source.sampleRate)) + 8
      guard let pcm = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
      var supplied = false
      var error: NSError?
      let result = converter.convert(to: pcm, error: &error) { _, status in
        guard !supplied else { status.pointee = .noDataNow; return nil }
        supplied = true
        status.pointee = .haveData
        return buffer
      }
      let count = Int(pcm.frameLength)
      guard result != .error, count > 0, let samples = pcm.int16ChannelData?[0] else { return }
      #if targetEnvironment(simulator)
      if self?.isSimulatorEcho() == true {
        // Preserve the stream clock and the agent's end-of-turn detection with silent PCM.
        samples.update(repeating: 0, count: count)
      }
      #endif
      var energy = 0.0
      for i in 0..<count { let v = Double(samples[i]) / 32768; energy += v * v }
      let rms = sqrt(energy / Double(count))
      let bytes = Data(bytes: samples, count: count * 2).base64EncodedString()
      self?.sendEvent("samples", ["id": id, "data": bytes, "rms": rms])
    }
    tapInstalled = true
    engine.prepare()
    try engine.start()
    player.play()
    observer = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] n in
      if (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue { self?.endInterrupted() }
    }
  }

  private var tapInstalled = false
  private var observer: NSObjectProtocol?

  private func play(_ encoded: String) {
    guard let data = Data(base64Encoded: encoded), data.count >= 2, let format = playbackFormat,
          let player, let id = owner,
          let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(data.count / 2)),
          let values = pcm.floatChannelData?[0] else { return }
    pcm.frameLength = pcm.frameCapacity
    data.withUnsafeBytes { raw in
      for i in 0..<Int(pcm.frameLength) { values[i] = Float(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: 2 * i, as: Int16.self))) / 32768 }
    }
    #if targetEnvironment(simulator)
    gateSimulatorEcho(until: .infinity)
    #endif
    let revision = playbackRevision
    scheduled += 1
    if scheduled == 1 { sendEvent("playing", ["id": id, "value": true]) }
    player.scheduleBuffer(pcm, completionCallbackType: .dataPlayedBack) { [weak self] _ in
      DispatchQueue.main.async {
        guard let self, self.owner == id, self.playbackRevision == revision else { return }
        self.scheduled -= 1
        if self.scheduled == 0 {
          #if targetEnvironment(simulator)
          self.gateSimulatorEcho(until: ProcessInfo.processInfo.systemUptime + 0.18)
          #endif
          self.sendEvent("playing", ["id": id, "value": false])
        }
      }
    }
    if !player.isPlaying { player.play() }
  }

  private func interrupt() {
    #if targetEnvironment(simulator)
    gateSimulatorEcho(until: ProcessInfo.processInfo.systemUptime + 0.18)
    #endif
    playbackRevision += 1
    player?.stop()
    if scheduled > 0, let id = owner { sendEvent("playing", ["id": id, "value": false]) }
    scheduled = 0
  }

  private func endInterrupted() {
    guard let id = owner else { return }
    stop()
    sendEvent("interrupted", ["id": id])
  }

  private func stop() {
    guard owner != nil else { return }
    if let observer { NotificationCenter.default.removeObserver(observer); self.observer = nil }
    if tapInstalled { engine?.inputNode.removeTap(onBus: 0); tapInstalled = false }
    interrupt()
    engine?.stop()
    engine = nil
    player = nil
    playbackFormat = nil
    owner = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}

// One recognition task per utterance. Retire the task before emitting a command
// so partials, final results and the phone's own spoken reply cannot run it twice.
private final class ForegroundSpeech {
  private(set) var owner: String?
  private var engine: AVAudioEngine?
  private var recognizer: SFSpeechRecognizer?
  private var task: SFSpeechRecognitionTask?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private let lock = NSLock()
  private var revision = 0
  private var retries = 0
  private var useSystemRecognizer = false
  private var paused = false
  private var settle: DispatchWorkItem?
  private var heard: ((String) -> Void)?
  private var failed: (() -> Void)?
  private var interruption: NSObjectProtocol?

  func start(_ id: String, _ language: String, ready: @escaping (Bool) -> Void,
             heard: @escaping (String) -> Void, failed: @escaping () -> Void) {
    stop()
    guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: language)) else { ready(false); return }
    owner = id
    let authorized: (SFSpeechRecognizerAuthorizationStatus) -> Void = { [weak self] status in
      DispatchQueue.main.async {
        guard let self, self.owner == id else { ready(false); return }
        guard status == .authorized else { self.stop(); ready(false); return }
        self.recognizer = recognizer
        self.heard = heard
        self.failed = failed
        let session = AVAudioSession.sharedInstance()
        let engine = AVAudioEngine()
        do {
          try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
          try session.setActive(true)
          let input = engine.inputNode
          let format = input.outputFormat(forBus: 0)
          guard format.sampleRate > 0, format.channelCount > 0 else { throw NSError(domain: "AounSpeech", code: 1) }
          input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            guard let self else { return }
            self.lock.lock(); defer { self.lock.unlock() }
            self.request?.append(buffer)
          }
          self.engine = engine
          self.next()
          try engine.start()
          self.interruption = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] note in
            guard let self, self.owner == id, (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue else { return }
            let report = self.failed
            self.stop()
            report?()
          }
          ready(true)
        } catch { self.stop(); ready(false) }
      }
    }
    let status = SFSpeechRecognizer.authorizationStatus()
    if status == .notDetermined { SFSpeechRecognizer.requestAuthorization(authorized) }
    else { authorized(status) }
  }

  private func retire() {
    revision += 1
    settle?.cancel(); settle = nil
    lock.lock(); let old = request; request = nil; lock.unlock()
    task?.cancel(); task = nil; old?.endAudio()
  }

  private func next() {
    retire()
    guard let id = owner, let recognizer, !paused else { return }
    let req = SFSpeechAudioBufferRecognitionRequest()
    req.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition && !useSystemRecognizer
    req.shouldReportPartialResults = true
    req.contextualStrings = ["يا رفيدة", "يا رفيد", "مواعيدي", "ملفي", "أدويتي", "اقري لي", "ما عندي مواصلات"]
    lock.lock(); request = req; lock.unlock()
    let generation = revision
    task = recognizer.recognitionTask(with: req) { [weak self] result, error in
      DispatchQueue.main.async {
        guard let self, self.owner == id, self.revision == generation, !self.paused else { return }
        let text = result?.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !text.isEmpty {
          self.retries = 0
          self.settle?.cancel()
          let finish = DispatchWorkItem { [weak self] in
            guard let self, self.revision == generation else { return }
            self.next()
            self.heard?(text)
          }
          self.settle = finish
          if result?.isFinal == true { finish.perform() }
          else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.8, execute: finish) }
        } else if error != nil || result?.isFinal == true {
          if self.settle != nil { return }
          let e = error as NSError?
          if let e, !(e.domain == "kAFAssistantErrorDomain" && e.code == 1110) {
            NSLog("[AounVoice] recognition error %@/%ld (device model required: %d)", e.domain, e.code, req.requiresOnDeviceRecognition)
            if req.requiresOnDeviceRecognition {
              // A locale may support local recognition before its model is installed.
              self.useSystemRecognizer = true
            } else {
              self.retries += 1
            }
          }
          self.retire()
          let expected = self.revision
          if self.retries >= 2 { let report = self.failed; self.stop(); report?(); return }
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            if self?.owner == id && self?.revision == expected { self?.next() }
          }
        }
      }
    }
  }

  func pause(_ value: Bool) {
    guard paused != value else { return }
    paused = value
    if value { retire() } else { next() }
  }

  func stop() {
    let active = engine != nil
    owner = nil; paused = false; retries = 0; useSystemRecognizer = false
    retire()
    if let interruption { NotificationCenter.default.removeObserver(interruption); self.interruption = nil }
    engine?.inputNode.removeTap(onBus: 0); engine?.stop(); engine = nil
    if active { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
    recognizer = nil; heard = nil; failed = nil
  }
}

// A short local recording uses the existing call audio route, so the microphone keeps streaming.
private final class LocalPromptPlayer: NSObject, AVAudioPlayerDelegate {
  private var audio: AVAudioPlayer?
  private var pending: Promise?
  private var deadline: DispatchWorkItem?

  func play(_ uri: String, _ promise: Promise) {
    stop()
    guard let url = URL(string: uri), url.isFileURL else { promise.resolve(false); return }
    do {
      let player = try AVAudioPlayer(contentsOf: url)
      audio = player
      pending = promise
      player.delegate = self
      guard player.play() else { finish(false); return }
      let timeout = DispatchWorkItem { [weak self] in self?.finish(false) }
      deadline = timeout
      DispatchQueue.main.asyncAfter(deadline: .now() + player.duration + 3, execute: timeout)
    } catch { promise.resolve(false) }
  }

  func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    if player === audio { finish(flag) }
  }
  func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    if player === audio { finish(false) }
  }
  func stop() { finish(true) }
  private func finish(_ success: Bool) {
    deadline?.cancel()
    deadline = nil
    audio?.delegate = nil
    audio?.stop()
    audio = nil
    pending?.resolve(success)
    pending = nil
  }
}

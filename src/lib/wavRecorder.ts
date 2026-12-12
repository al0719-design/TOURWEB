/**
 * 錄音成 16 kHz 單聲道 WAV。iPhone 的 MediaRecorder 只能錄 mp4，Gemini 不一定吃，
 * 所以直接收 PCM 自己包成 WAV，各家瀏覽器都一樣。錄音只留在記憶體裡。
 */
export class WavRecorder {
  private ctx?: AudioContext
  private stream?: MediaStream
  private node?: ScriptProcessorNode
  private chunks: Float32Array[] = []
  private rate = 44100
  onLevel?: (v: number) => void

  async start() {
    // iPhone 要在按下的當下建立 AudioContext，否則會處於暫停狀態
    this.ctx = new AudioContext()
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch (e) { await this.ctx.close(); throw e }
    if (this.ctx.state === 'suspended') await this.ctx.resume()
    this.rate = this.ctx.sampleRate
    const src = this.ctx.createMediaStreamSource(this.stream)
    this.node = this.ctx.createScriptProcessor(4096, 1, 1)
    this.chunks = []
    this.node.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0)
      this.chunks.push(new Float32Array(d))
      let peak = 0
      for (let i = 0; i < d.length; i += 64) peak = Math.max(peak, Math.abs(d[i]))
      this.onLevel?.(peak)
    }
    src.connect(this.node)
    this.node.connect(this.ctx.destination)
  }

  /** 停止並回傳 base64 WAV 與秒數 */
  async stop(): Promise<{ base64: string; seconds: number }> {
    this.node?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    await this.ctx?.close()
    const len = this.chunks.reduce((n, c) => n + c.length, 0)
    const all = new Float32Array(len)
    let o = 0
    for (const c of this.chunks) { all.set(c, o); o += c.length }
    this.chunks = []
    // 降頻到 16 kHz
    const target = 16000
    const ratio = this.rate / target
    const out = new Int16Array(Math.floor(all.length / ratio))
    for (let i = 0; i < out.length; i++) {
      const s = Math.max(-1, Math.min(1, all[Math.floor(i * ratio)]))
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff
    }
    const buf = new ArrayBuffer(44 + out.length * 2)
    const v = new DataView(buf)
    const w = (p: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i)) }
    w(0, 'RIFF'); v.setUint32(4, 36 + out.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ')
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
    v.setUint32(24, target, true); v.setUint32(28, target * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
    w(36, 'data'); v.setUint32(40, out.length * 2, true)
    new Int16Array(buf, 44).set(out)
    const bytes = new Uint8Array(buf)
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return { base64: btoa(bin), seconds: out.length / target }
  }
}

declare module 'kafkajs-snappy' {
  /** Snappy codec factory for kafkajs (CompressionCodecs[CompressionTypes.Snappy]). */
  const createSnappyCodec: () => {
    compress(encoder: { buffer: Buffer }): Promise<Buffer>;
    decompress(buffer: Buffer): Promise<Buffer>;
  };
  export default createSnappyCodec;
}

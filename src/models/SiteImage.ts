import mongoose, { Document, Schema } from 'mongoose';

export interface ISiteImage extends Document {
  data: Buffer;
  contentType: string;
  kind: 'menu' | 'event';
  order: number;
  createdAt: Date;
}

const siteImageSchema = new Schema<ISiteImage>(
  {
    data: { type: Buffer, required: true },
    contentType: { type: String, required: true },
    kind: { type: String, enum: ['menu', 'event'], required: true, index: true },
    order: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export default mongoose.model<ISiteImage>('SiteImage', siteImageSchema);

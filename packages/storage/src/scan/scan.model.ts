import type { Ref, DocumentType, ReturnModelType } from "@typegoose/typegoose";
import { isDocument } from "@typegoose/typegoose";
import { index, modelOptions, prop } from "@typegoose/typegoose";
import { ObjectId } from "mongodb";
import { ScanProfile } from "../scanProfile/scanProfile.model.js";
import { getModel } from "../lib/mongoose.js";

@modelOptions({ schemaOptions: { _id: false } })
export class Issue {
  @prop({ required: true })
  public url: string;

  @prop({ required: true })
  public errorCode: string;

  @prop({ required: true, enum: ["error", "warning", "notice"] })
  public severity!: "error" | "warning" | "notice";

  @prop({ required: true })
  public description: string;

  @prop()
  public context?: string;

  @prop()
  public selector?: string;
}

@modelOptions({
  schemaOptions: { _id: false, suppressReservedKeysWarning: true },
})
export class Issues {
  @prop({ required: true })
  public errors: number = 0;
  @prop({ required: true })
  public warnings: number = 0;
  @prop({ required: true })
  public notices: number = 0;
}

@modelOptions({ schemaOptions: { _id: false } })
export class Page {
  @prop({ required: true })
  public url: string;
  @prop()
  public title?: string;
  @prop()
  public issues?: Issues;
  @prop()
  public score?: number;

  public constructor(url: string) {
    this.url = url;
  }
}

@index({ status: 1, executionScheduledFor: 1 })
@index(
  { completedAt: 1 },
  { expireAfterSeconds: 60 * 60 * 24 * 90 }, // Expire after 90 days
)
@modelOptions({
  schemaOptions: { collection: "scans", versionKey: false },
  options: { automaticName: false },
})
export class Scan {
  public _id: ObjectId;

  @prop({
    required: true,
    ref: () => "ScanProfile",
  })
  public profile: Ref<ScanProfile>;

  @prop({ required: true, type: () => [Page] })
  public pages: Page[];

  @prop({ required: true, enum: ["queued", "running", "completed", "failed"] })
  public status!: "queued" | "running" | "completed" | "failed";

  @prop({ default: 0 })
  public scannedPages!: number;

  @prop({ type: () => [Issue] })
  issues?: Issue[];

  @prop()
  public error?: string;

  @prop({ required: true })
  public scheduledBy: "system" | string;

  @prop({ default: Date.now })
  public createdAt!: Date;

  @prop({ default: Date.now })
  public updatedAt!: Date;

  @prop({ default: Date.now })
  public executionScheduledFor!: Date;

  @prop()
  public completedAt?: Date;

  public static async findPending(this: ReturnModelType<typeof Scan>) {
    return this.find({
      status: { $in: ["queued"] },
      executionScheduledFor: { $lte: new Date() },
    }).exec();
  }

  public static async getNextPending(this: ReturnModelType<typeof Scan>) {
    return this.findOneAndUpdate(
      {
        status: { $in: ["queued"] },
        executionScheduledFor: { $lte: new Date() },
      },
      {
        status: "running",
        scannedPages: 0,
      },
    ).exec();
  }

  public static async nextScanOfProfile(
    this: ReturnModelType<typeof Scan>,
    profileId: string | ObjectId,
  ) {
    return this.findOne(
      { profile: profileId, status: { $in: ["queued", "running"] } },
      null,
      {
        sort: { executionScheduledFor: 1 },
      },
    ).exec();
  }

  /** Whether a scan is running or waiting, not counting future cron scans. */
  public static async hasDueScan(
    this: ReturnModelType<typeof Scan>,
    profileId: string | ObjectId,
  ): Promise<boolean> {
    const scan = await this.exists({
      profile: profileId,
      $or: [
        { status: "running" },
        { status: "queued", executionScheduledFor: { $lte: new Date() } },
      ],
    });
    return scan !== null;
  }

  public static async lastScanOfProfile(
    this: ReturnModelType<typeof Scan>,
    profileId: string,
  ) {
    return this.findOne(
      { profile: profileId, status: { $ne: "queued" } },
      null,
      {
        sort: { executionScheduledFor: -1 },
      },
    ).exec();
  }

  public static async lastSuccessfulScanOfProfile(
    this: ReturnModelType<typeof Scan>,
    profileId: string,
  ) {
    return this.findOne(
      { profile: profileId, completedAt: { $exists: true } },
      null,
      {
        sort: { completedAt: -1 },
      },
    ).exec();
  }

  public static async createForProfile(
    this: ReturnModelType<typeof Scan>,
    profile: DocumentType<ScanProfile>,
    scheduledFor: Date,
    scheduler: string = "system",
  ) {
    return this.create({
      profile: profile._id,
      status: "queued",
      scheduledBy: scheduler,
      executionScheduledFor: scheduledFor,
      pages: profile.paths.map(
        (path) => new Page(`https://${profile.domain}${path}`),
      ),
    });
  }

  public static async scheduleNextForProfile(
    this: ReturnModelType<typeof Scan>,
    profile: DocumentType<ScanProfile>,
  ) {
    const executionDate = profile.nextExecution();
    if (!executionDate) {
      return null;
    }

    return this.createForProfile(profile, executionDate);
  }

  public static async deleteScheduledForProfile(
    this: ReturnModelType<typeof Scan>,
    profile: DocumentType<ScanProfile>,
  ) {
    return this.findOneAndDelete({
      profile: profile._id,
      status: "queued",
      scheduledBy: "system",
    }).exec();
  }

  public async regeneratePageUrls(this: DocumentType<Scan>) {
    if (this.status !== "queued") {
      throw new Error("Can only regenerate page urls for queued scans");
    }
    await this.populate("profile");
    const profile = this.profile;
    if (!isDocument(profile)) {
      throw new Error("Profile population failed ");
    }
    this.pages = profile.paths.map(
      (path) => new Page(`https://${profile.domain}${path}`),
    );
    await this.save();
  }

  public async markAsRunning(this: DocumentType<Scan>) {
    this.status = "running";
    this.scannedPages = 0;
    await this.save();
  }

  public async updateScannedPages(
    this: DocumentType<Scan>,
    scannedPages: number,
  ) {
    this.scannedPages = scannedPages;
    await ScanModel.updateOne({ _id: this._id }, { $set: { scannedPages } });
  }

  public async markAsCompleted(this: DocumentType<Scan>) {
    this.status = "completed";
    this.scannedPages = this.pages.length;
    this.completedAt = new Date();
    await this.save();
  }

  public async markAsFailed(this: DocumentType<Scan>, error: string) {
    this.status = "failed";
    this.error = error;
    await this.save();
  }

  public getIssueSummary(this: Scan) {
    const summary = this.pages.reduce(
      (c: Issues & { score: number }, page) => {
        return {
          errors: c.errors + (page.issues?.errors || 0),
          warnings: c.warnings + (page.issues?.warnings || 0),
          notices: c.notices + (page.issues?.notices || 0),
          score: c.score + (page.score || 0),
        };
      },
      { errors: 0, warnings: 0, notices: 0, score: 0 },
    );
    summary.score = Math.round(summary.score / this.pages.length);
    return summary;
  }
}

export const ScanModel = getModel(Scan, "Scan");

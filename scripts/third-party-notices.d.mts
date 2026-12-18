export interface ShippedTextFile {
  name: string;
  text: string;
}

export interface BundledCopy {
  name: string;
  version: string;
  location: string;
  license: string;
  repository: string;
  licenseFiles: ShippedTextFile[];
  noticeFiles: ShippedTextFile[];
  flags: string[];
}

export function compareCopies(left: BundledCopy, right: BundledCopy): number;

export function collectBundledCopies(root?: string | undefined): Promise<BundledCopy[]>;

export function inventoryKeys(text: string): string[];

export function generateNotices(root?: string | undefined): Promise<string>;

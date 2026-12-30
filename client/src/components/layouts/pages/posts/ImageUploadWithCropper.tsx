//src/components/pages/posts/ImageUploadWithCropper.tsx
"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import Image from "next/image";
import { useDropzone } from "react-dropzone";
import { dataURLtoFile } from "@/components/shared/dataURLtoFile";

/** An image the post already has (edit page). */
export type ExistingPostImage = { id: string; url: string };

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import ImageCropper from "@/components/shared/ImageCropper";

interface ImageUploadWithCropperProps {
  value: File[];

  onChange: (newFiles: File[], retainedImages: ExistingPostImage[]) => void;

  maxFiles?: number;

  existingImages?: ExistingPostImage[];
}

// The cropped copy (JPEG) is what gets uploaded; the API takes up to 8 MB per image.
const MAX_FILE_SIZE = 8 * 1024 * 1024;

// Shared empty defaults: a new [] on every render would look like a change each time.
const NO_FILES: File[] = [];
const NO_IMAGES: ExistingPostImage[] = [];

/** The file as a data: URL, for its preview (nothing to revoke afterwards). */
const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

export default function ImageUploadWithCropper({
  value = NO_FILES,
  onChange,
  maxFiles = 5,
  existingImages = NO_IMAGES,
}: ImageUploadWithCropperProps) {
  const [newFilePreviews, setNewFilePreviews] = useState<string[]>([]);

  const [retainedImages, setRetainedImages] =
    useState<ExistingPostImage[]>(existingImages);

  const [error, setError] = useState<string | null>(null);
  const [croppingImage, setCroppingImage] = useState<string | null>(null);

  // The post's saved images changed (loaded or saved again): start from them. Done
  // during render, not in an effect, so there is no extra render with the old list.
  const [syncedExistingImages, setSyncedExistingImages] = useState(existingImages);
  if (existingImages !== syncedExistingImages) {
    setSyncedExistingImages(existingImages);
    setRetainedImages(existingImages);
  }

  // Previews of the new files, read in the background.
  useEffect(() => {
    let cancelled = false;
    Promise.all(value.map(readAsDataUrl)).then(
      (urls) => {
        if (!cancelled) setNewFilePreviews(urls);
      },
      (error: unknown) => console.error("[images] reading a picture for its preview failed", error),
    );
    return () => {
      cancelled = true;
    };
  }, [value]);

  const totalImageCount = retainedImages.length + value.length;

  const onDrop = useCallback((acceptedFiles: File[], fileRejections: any[]) => {
    setError(null);
    if (fileRejections.length > 0) {
      setError(fileRejections[0].errors[0].message);
      return;
    }
    if (acceptedFiles.length > 0) {
      const file = acceptedFiles[0];
      const reader = new FileReader();
      reader.onload = () => setCroppingImage(reader.result as string);
      reader.readAsDataURL(file);
    }
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      "image/jpeg": [".jpg", ".jpeg"],
      "image/png": [".png"],
      "image/webp": [".webp"],
    },
    maxSize: MAX_FILE_SIZE,
    multiple: false,
    disabled: totalImageCount >= maxFiles,
  });

  const handleCropComplete = (croppedImageBase64: string) => {
    const newFile = dataURLtoFile(
      croppedImageBase64,
      `post-image-${Date.now()}.jpg`,
    );
    if (newFile) {
      const newFilesArray = [...value, newFile];

      onChange(newFilesArray, retainedImages);
    }
    setCroppingImage(null);
  };

  const removeNewFile = (indexToRemove: number) => {
    const newFilesArray = value.filter((_, index) => index !== indexToRemove);

    onChange(newFilesArray, retainedImages);
  };

  const removeExistingFile = (idToRemove: string) => {
    const newRetainedArray = retainedImages.filter(
      (img) => img.id !== idToRemove,
    );
    setRetainedImages(newRetainedArray);

    onChange(value, newRetainedArray);
  };

  return (
    <div className="space-y-4">
      {totalImageCount < maxFiles && (
        <div
          {...getRootProps()}
          className={cn(
            "border border-dashed p-8 text-center cursor-pointer transition-colors",
            isDragActive
              ? "border-primary bg-primary/10"
              : "border-border hover:border-primary/50",
          )}
        >
          <input {...getInputProps()} />
          <div className="flex flex-col items-center justify-center text-muted-foreground">
            <p className="font-semibold">
              Drag &amp; drop an image or click to select
            </p>
            <p className="text-xs mt-1">
              ({totalImageCount}/{maxFiles}) Added · JPG, PNG, or WebP, up to 8 MB each
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="text-sm text-destructive flex items-center gap-2">
          <p>{error}</p>
        </div>
      )}

      {/* ======================================================= */}
      {/* === STEP 3: UPDATE THE DISPLAY LOGIC === */}
      {/* ======================================================= */}
      {totalImageCount > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-4">
          {/* Render Existing Images */}
          {retainedImages.map((image) => (
            <div key={image.id} className="relative group aspect-square">
              <Image
                src={image.url}
                alt="Existing image"
                fill
                className="object-cover border"
              />
              <Button
                type="button"
                variant="destructive"
                size="icon"
                className="absolute top-1 right-1 h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity"
                onClick={() => removeExistingFile(image.id)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}

          {/* Render Previews of NEWLY Added Files */}
          {newFilePreviews.map((src, index) => (
            <div key={`${index}-${src.length}`} className="relative group aspect-square">
              <Image
                src={src}
                alt={`Preview ${index + 1}`}
                fill
                className="object-cover border"
              />
              <Button
                type="button"
                variant="destructive"
                size="icon"
                className="absolute top-1 right-1 h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity"
                onClick={() => removeNewFile(index)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* Cropper Dialog (No changes needed here) */}
      <Dialog
        open={!!croppingImage}
        onOpenChange={(isOpen) => !isOpen && setCroppingImage(null)}
      >
        <DialogContent className="sm:max-w-lg p-0">
          <DialogHeader className="p-4 sm:p-6 border-b">
            <DialogTitle>Crop your image</DialogTitle>
            <DialogDescription>
              Adjust the selection to fit your desired image area.
            </DialogDescription>
          </DialogHeader>
          {croppingImage && (
            <ImageCropper
              imageSrc={croppingImage}
              aspect={16 / 9}
              onCropDone={handleCropComplete}
              onCancel={() => setCroppingImage(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

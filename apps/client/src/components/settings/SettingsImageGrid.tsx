"use client";

import { imageUrl } from "@/lib/utils";
import { Eye } from "@backshelf/icons";
import type { Image } from "@workspace/api/api";
import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import {
  Row,
  RowMain,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import ImageComponent from "next/image";
import { useState } from "react";

export default function SettingsImageGrid({ images }: { images: Image[] }) {
  const [selectedImage, setSelectedImage] = useState<Image | null>(null);

  if (images.length === 0) {
    return (
      <div className={"py-8 text-center text-ink-soft"}>
        No images uploaded yet.
      </div>
    );
  }

  return (
    <>
      <Rows className={"border-t border-b border-rule"}>
        {images.map((image) => (
          <Row key={image.id}>
            <div
              className={
                "relative size-10 shrink-0 overflow-hidden rounded-sm border border-rule/70 bg-paper-sunk"
              }
            >
              <ImageComponent
                src={imageUrl(image.assetPath, 128)}
                alt={image.name}
                fill
                className={"object-cover"}
                sizes="40px"
              />
            </div>
            <RowMain>
              <RowTitle title={image.name}>{image.name}</RowTitle>
            </RowMain>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Preview ${image.name}`}
              title={`Preview ${image.name}`}
              onClick={() => setSelectedImage(image)}
              className={"shrink-0 text-ink-soft hover:text-ink coarse:size-11"}
            >
              <Eye size={14} aria-hidden />
            </Button>
          </Row>
        ))}
      </Rows>

      <Dialog
        open={selectedImage != null}
        onOpenChange={(open) => !open && setSelectedImage(null)}
      >
        <DialogContent className={"sm:max-w-lg"}>
          {selectedImage && (
            <>
              <DialogHeader>
                <DialogTitle>{selectedImage.name}</DialogTitle>
              </DialogHeader>
              <ImageComponent
                src={imageUrl(selectedImage.assetPath, 1024)}
                alt={selectedImage.name}
                width={600}
                height={600}
                className={
                  "max-h-[70vh] w-full rounded-(--radius) bg-paper-sunk object-contain"
                }
              />
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

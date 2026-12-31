---
name: files
description: "Files and Uploads (yaks.app). Build and check a private draft with app_preview before app_deploy: phone and desktop screenshots, page console and errors, isolated test data and a private preview URL. app_deploy's reload levels and the yak-release event, with a notice keeping unsaved input; app_files: what a write returns, the patch and fetch ops, version history and restore, page URLs and 404 handling, icon.png and icon.svg for the app's icon. A resumable file queue for a folder, drop, or picker; upload() for one file and the ./api/blob URL serving its bytes; MCP uploads from ChatGPT or local files, inbound email fallback, attachment and image rows, file metadata, multipart uploads, who may upload, guest album links, deleting or erasing an upload, photos of children, vocab.json size and type limits, ?width= image sizes, ?download of the original, ./api/blob/zip of many files, a gallery without duplicates, and publish() for a public file at a path of the app's URL, ahead of its worker, whatever its access."
---

# Files and Uploads

An app's store cannot hold raw bytes: you cannot write a file into a component
the way you write a title or a number. This page covers how you write the app's
own files with `app_files`, then, for the files its visitors send, what `upload`
accepts and returns, the URL they are served from, the two rows one upload
writes, who may upload and who may read, how to delete an upload and how to
erase one for good, how the app limits which files it accepts, downscaling a
phone photo so it uploads quickly, and a photo gallery that does not show the
same picture twice.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [Writing app files with app_files](writing-app-files-with-appfiles.md):
  Drafts; Working beside other agents; Options
- [Checking a draft with app_preview](checking-a-draft-with-apppreview.md)
- [Checking a draft with app_preview (part 2)](checking-a-draft-with-apppreview-part-2.md):
  A preview that follows the draft
- [App navigation](app-navigation.md)
- [Visitor location](visitor-location.md)
- [Page URLs and 404 handling](page-urls-and-404-handling.md)
- [Releases and reload notices for open pages](releases-and-reload-notices-for-open-pages.md):
  Updates in an open page; Custom reload notice
- [File history and restore](file-history-and-restore.md)
- [The app's icon: icon.png and icon.svg](the-apps-icon-iconpng-and-iconsvg.md)
- [Uploading files from a page](uploading-files-from-a-page.md)
- [Uploading a file with upload](uploading-a-file-with-upload.md)
- [Uploading through MCP](uploading-through-mcp.md): Publishing a file through
  MCP; Uploading a local file with yak; Linking an upload to an existing
  document; Inbound email fallback
- [Searching documents](searching-documents.md)
- [Content addressing](content-addressing.md)
- [The rows an upload writes: blob and attachment](the-rows-an-upload-writes-blob-and-attachment.md)
- [Image width and height: image](image-width-and-height-image.md)
- [Image sizes: ?width=](image-sizes-width.md)
- [Many files as one download: ./api/blob/zip](many-files-as-one-download-apiblobzip.md)
- [Embedded file metadata](embedded-file-metadata.md)
- [Showing an upload from your own component](showing-an-upload-from-your-own-component.md)
- [HTTP endpoints for uploads: ./api/blob](http-endpoints-for-uploads-apiblob.md)
- [Large files: uploading in parts and resuming](large-files-uploading-in-parts-and-resuming.md)
- [Upload and read permissions](upload-and-read-permissions.md)
- [Guest albums: a link to one album](guest-albums-a-link-to-one-album.md)
- [Deleting an upload](deleting-an-upload.md)
- [Erasing an upload](erasing-an-upload.md): Saying what the app does: hidden,
  or erased; Erasing an album when it expires
- [Photos of other people, and of children](photos-of-other-people-and-of-children.md)
- [Size and type limits, and downscaling images](size-and-type-limits-and-downscaling-images.md)
- [Drag-and-drop and multiple files](drag-and-drop-and-multiple-files.md)
- [Example: a complete photo gallery](example-a-complete-photo-gallery.md)
- [Public files: publish](public-files-publish.md): Blog publication
- [Limitations](limitations.md)

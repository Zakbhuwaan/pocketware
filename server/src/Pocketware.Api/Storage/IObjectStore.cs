namespace Pocketware.Api.Storage;

/// <summary>Each method is exactly one Object Storage API request (that's how the kill switch counts them).</summary>
public interface IObjectStore
{
    /// <summary>Short-lived link the phone uploads one photo to directly (the bytes never touch the VM).</summary>
    Task<Uri> CreateUploadUrlAsync(string objectName, TimeSpan lifetime, CancellationToken ct);
    Task<Uri> CreateDownloadUrlAsync(string objectName, TimeSpan lifetime, CancellationToken ct);
    /// <summary>Size of an object in bytes, or null if it doesn't exist.</summary>
    Task<long?> GetSizeAsync(string objectName, CancellationToken ct);
    Task DeleteAsync(string objectName, CancellationToken ct);
    /// <summary>Bucket's approximate total size in bytes.</summary>
    Task<long> GetBucketSizeAsync(CancellationToken ct);
}

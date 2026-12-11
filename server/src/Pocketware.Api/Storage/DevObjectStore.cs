namespace Pocketware.Api.Storage;

/// <summary>Local development only (POCKETWARE_DEV=1): pretends to be a bucket, makes no network calls.</summary>
public sealed class DevObjectStore : IObjectStore
{
    private readonly Dictionary<string, long> _objects = [];

    public Task<Uri> CreateUploadUrlAsync(string objectName, TimeSpan lifetime, CancellationToken ct)
    {
        lock (_objects) _objects[objectName] = 400_000;
        return Task.FromResult(new Uri($"http://localhost/dev-upload/{objectName}"));
    }

    public Task<Uri> CreateDownloadUrlAsync(string objectName, TimeSpan lifetime, CancellationToken ct) =>
        Task.FromResult(new Uri($"http://localhost/dev-download/{objectName}"));

    public Task<long?> GetSizeAsync(string objectName, CancellationToken ct)
    {
        lock (_objects) return Task.FromResult(_objects.TryGetValue(objectName, out var b) ? b : (long?)null);
    }

    public Task DeleteAsync(string objectName, CancellationToken ct)
    {
        lock (_objects) _objects.Remove(objectName);
        return Task.CompletedTask;
    }

    public Task<long> GetBucketSizeAsync(CancellationToken ct)
    {
        lock (_objects) return Task.FromResult(_objects.Values.Sum());
    }
}

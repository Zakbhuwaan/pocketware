using Oci.Common.Auth;
using Oci.ObjectstorageService;
using Oci.ObjectstorageService.Models;
using Oci.ObjectstorageService.Requests;

namespace Pocketware.Api.Storage;

/// <summary>
/// Oracle Object Storage. Auth uses the VM's instance principal (no key files on disk): create a
/// dynamic group for the VM and a policy allowing it to manage objects in the one bucket.
/// </summary>
public sealed class OciObjectStore(string region, string ns, string bucket) : IObjectStore, IDisposable
{
    private readonly ObjectStorageClient _client = CreateClient(region);

    private static ObjectStorageClient CreateClient(string region)
    {
        var client = new ObjectStorageClient(new InstancePrincipalsAuthenticationDetailsProvider());
        client.SetRegion(region); // e.g. ap-mumbai-1
        return client;
    }

    private readonly Uri _base = new($"https://objectstorage.{region}.oraclecloud.com");

    public Task<Uri> CreateUploadUrlAsync(string objectName, TimeSpan lifetime, CancellationToken ct) =>
        CreatePar(objectName, CreatePreauthenticatedRequestDetails.AccessTypeEnum.ObjectWrite, lifetime, ct);

    public Task<Uri> CreateDownloadUrlAsync(string objectName, TimeSpan lifetime, CancellationToken ct) =>
        CreatePar(objectName, CreatePreauthenticatedRequestDetails.AccessTypeEnum.ObjectRead, lifetime, ct);

    private async Task<Uri> CreatePar(string objectName, CreatePreauthenticatedRequestDetails.AccessTypeEnum access,
        TimeSpan lifetime, CancellationToken ct)
    {
        var res = await _client.CreatePreauthenticatedRequest(new CreatePreauthenticatedRequestRequest
        {
            NamespaceName = ns,
            BucketName = bucket,
            CreatePreauthenticatedRequestDetails = new CreatePreauthenticatedRequestDetails
            {
                Name = $"pw-{Guid.NewGuid():N}",
                ObjectName = objectName,
                AccessType = access,
                TimeExpires = DateTime.UtcNow.Add(lifetime),
            },
        }, cancellationToken: ct);
        return new Uri(_base, res.PreauthenticatedRequest.AccessUri);
    }

    public async Task<long?> GetSizeAsync(string objectName, CancellationToken ct)
    {
        try
        {
            var res = await _client.HeadObject(new HeadObjectRequest
            { NamespaceName = ns, BucketName = bucket, ObjectName = objectName }, cancellationToken: ct);
            return res.ContentLength;
        }
        catch (Oci.Common.Model.OciException e) when (e.StatusCode == System.Net.HttpStatusCode.NotFound)
        {
            return null;
        }
    }

    public Task DeleteAsync(string objectName, CancellationToken ct) =>
        _client.DeleteObject(new DeleteObjectRequest
        { NamespaceName = ns, BucketName = bucket, ObjectName = objectName }, cancellationToken: ct);

    public async Task<long> GetBucketSizeAsync(CancellationToken ct)
    {
        var res = await _client.GetBucket(new GetBucketRequest
        {
            NamespaceName = ns,
            BucketName = bucket,
            Fields = [GetBucketRequest.FieldsEnum.ApproximateSize],
        }, cancellationToken: ct);
        return res.Bucket.ApproximateSize ?? 0;
    }

    public void Dispose() => _client.Dispose();
}
